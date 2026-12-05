#!/usr/bin/env python3
"""학교 학사일정(고사·방학) 수집, 정리, 웹 데이터 생성.

  python scripts/school_calendar.py fetch --year 2026 --office B10            # 교육청 단위(인증키 필요)
  python scripts/school_calendar.py fetch --year 2026 --school 7010073        # 학교 하나(인증키 없어도 됨)
  python scripts/school_calendar.py fetch --year 2026 --watch                 # watch.csv의 학교들(인증키 없어도 됨)
  python scripts/school_calendar.py derive --year 2026                        # rows → events
  python scripts/school_calendar.py site --out _site                          # 웹 데이터와 페이지 생성
  python scripts/school_calendar.py check                                     # 형식 검사

인증키는 환경 변수 NEIS_API_KEY에서 읽는다. 키가 없으면 나이스가 한 번에 5건만 주므로
날짜를 커서로 옮겨 가며 받는다(학교 하나의 1년치에 약 45번 호출).

데이터는 학년도(3월 1일 ~ 다음 해 2월 말)와 교육청 코드로 나눠 CSV로 저장한다. 구조는 schema/README.md 참고.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import csv
import datetime as dt
import json
import os
import re
import shutil
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
SCHEMA = json.loads((ROOT / "schema" / "schema.json").read_text(encoding="utf-8"))
SCHEMA_VERSION = SCHEMA["schema_version"]
OFFICES: dict[str, str] = SCHEMA["offices"]
KINDS: dict[str, dict] = SCHEMA["kinds"]
# 분류 규칙(classify, derive_school)을 바꾸면 올린다. 지난 학년도도 rows에서 다시 만들 수 있다.
RULES_VERSION = 1

API = "https://open.neis.go.kr/hub"
KEY = os.environ.get("NEIS_API_KEY", "").strip()
KST = dt.timezone(dt.timedelta(hours=9))

SCHOOL_COLS = ["school_code", "office_code", "name", "course", "hs_type", "hs_track", "found", "coedu",
               "sido", "sigungu", "updated"]
ROW_COLS = ["school_code", "date", "event", "grades", "sbtr"]
EVENT_COLS = ["school_code", "year", "kind", "term", "start", "end", "days", "grades", "label", "source"]
CORR_COLS = ["school_code", "year", "kind", "term", "start", "end", "grades", "action", "note", "github"]
# 선생님이 PR로 고치는 표(corrections/README.md)
SUBJECT_COLS = ["word", "action", "reason", "github"]
EXTRA_SCHOOL_COLS = ["school_code", "office_code", "name", "course", "sido", "sigungu", "lat", "lng", "reason", "github"]

# 저장할 행만 고른다: 고사, 방학, 개학. 나머지 행사는 저장하지 않는다.
KEEP_ROW = re.compile(r"중간|기말|지필|고사|시험|평가|방학|개학")


def today() -> dt.date:
    return dt.datetime.now(KST).date()


def school_year_of(d: dt.date) -> int:
    return d.year if d.month >= 3 else d.year - 1


def year_range(year: int) -> tuple[str, str]:
    return f"{year}0301", f"{year + 1}0228" if (year + 1) % 4 else f"{year + 1}0229"


# ---------------- NEIS ----------------
def neis(endpoint: str, params: dict, page: int = 1, size: int = 1000) -> tuple[list[dict], int]:
    q = {"Type": "json", "pIndex": page, "pSize": size if KEY else 5, **params}
    if KEY:
        q["KEY"] = KEY
    url = f"{API}/{endpoint}?{urllib.parse.urlencode(q)}"
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                d = json.load(r)
            break
        except Exception as e:  # noqa: BLE001
            if attempt == 3:
                raise
            print(f"  재시도 {attempt + 1}: {e}", file=sys.stderr)
            time.sleep(2 * (attempt + 1))
    time.sleep(0.12 if KEY else 0.2)
    if endpoint not in d:
        code = d.get("RESULT", {}).get("CODE", "")
        if code == "INFO-200":  # 해당하는 데이터가 없음
            return [], 0
        raise RuntimeError(f"NEIS 오류: {d}")
    head, body = d[endpoint]
    return body.get("row", []), head["head"][0]["list_total_count"] if "head" in head else 0


def neis_all(endpoint: str, params: dict) -> list[dict]:
    """인증키가 있을 때: 1,000건씩 페이지를 넘겨 모두 받는다."""
    rows, page = [], 1
    while True:
        got, total = neis(endpoint, params, page)
        rows += got
        if len(rows) >= total or not got:
            return rows
        page += 1


def neis_schedule_cursor(office: str, school: str, start: str, end: str) -> list[dict]:
    """인증키가 없을 때: 5건씩, 마지막 날짜를 다음 시작일로 옮겨 가며 받는다."""
    rows, seen, cur = [], set(), start
    while cur <= end:
        got, _ = neis("SchoolSchedule", {"ATPT_OFCDC_SC_CODE": office, "SD_SCHUL_CODE": school,
                                         "AA_FROM_YMD": cur, "AA_TO_YMD": end})
        if not got:
            break
        for r in got:
            k = (r["AA_YMD"], r["EVENT_NM"], r.get("ONE_GRADE_EVENT_YN"), r.get("TW_GRADE_EVENT_YN"))
            if k not in seen:
                seen.add(k)
                rows.append(r)
        last = got[-1]["AA_YMD"]
        if len(got) < 5:
            break
        # 다섯 건이 모두 같은 날이면 그날의 나머지는 놓칠 수 있으므로 다음 날로 넘어간다.
        nxt = last if got[0]["AA_YMD"] != last else (dt.date.fromisoformat(f"{last[:4]}-{last[4:6]}-{last[6:]}")
                                                    + dt.timedelta(days=1)).strftime("%Y%m%d")
        if nxt == cur:
            nxt = (dt.date.fromisoformat(f"{cur[:4]}-{cur[4:6]}-{cur[6:]}") + dt.timedelta(days=1)).strftime("%Y%m%d")
        cur = nxt
    return rows


def grades_of(r: dict) -> str:
    keys = ["ONE", "TW", "THREE", "FR", "FIV", "SIX"]
    return "".join(str(i + 1) for i, k in enumerate(keys) if r.get(f"{k}_GRADE_EVENT_YN") == "Y")


def to_row(r: dict) -> dict:
    d = r["AA_YMD"]
    return {"school_code": r["SD_SCHUL_CODE"], "date": f"{d[:4]}-{d[4:6]}-{d[6:]}", "event": r["EVENT_NM"].strip(),
            "grades": grades_of(r), "sbtr": r.get("SBTR_DD_SC_NM") or ""}


def to_school(r: dict) -> dict:
    addr = (r.get("ORG_RDNMA") or "").split()
    return {"school_code": r["SD_SCHUL_CODE"], "office_code": r["ATPT_OFCDC_SC_CODE"], "name": r["SCHUL_NM"],
            "course": r.get("SCHUL_KND_SC_NM") or "", "hs_type": r.get("HS_SC_NM") or "",
            "hs_track": r.get("HS_GNRL_BUSNS_SC_NM") or "", "found": r.get("FOND_SC_NM") or "",
            "coedu": r.get("COEDU_SC_NM") or "", "sido": r.get("LCTN_SC_NM") or "",
            "sigungu": addr[1] if len(addr) > 1 else "", "updated": today().isoformat()}


# ---------------- 저장 ----------------
def read_csv(p: Path) -> list[dict]:
    if not p.exists():
        return []
    with p.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def write_csv(p: Path, cols: list[str], rows: list[dict]) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=cols, lineterminator="\n")
        w.writeheader()
        for r in rows:
            w.writerow({c: r.get(c, "") for c in cols})


def merge_by_school(p: Path, cols: list[str], new: list[dict], schools: set[str], key) -> None:
    """같은 학교의 기존 행은 새 행으로 바꾸고, 다른 학교 행은 그대로 둔다."""
    old = [r for r in read_csv(p) if r["school_code"] not in schools]
    write_csv(p, cols, sorted(old + new, key=key))


def ypath(year: int, kind: str, office: str) -> Path:
    return DATA / str(year) / kind / f"{office}.csv"


# ---------------- fetch ----------------
def find_office(school: str) -> str:
    for p in DATA.glob("*/schools/*.csv"):
        for r in read_csv(p):
            if r["school_code"] == school:
                return r["office_code"]
    for office in OFFICES:
        got, _ = neis("schoolInfo", {"ATPT_OFCDC_SC_CODE": office, "SD_SCHUL_CODE": school})
        if got:
            return office
    raise SystemExit(f"학교 코드를 찾지 못했습니다: {school}")


def fetch_school(year: int, office: str, school: str) -> None:
    info, _ = neis("schoolInfo", {"ATPT_OFCDC_SC_CODE": office, "SD_SCHUL_CODE": school})
    if not info:
        print(f"학교 정보 없음: {office} {school}", file=sys.stderr)
        return
    s = to_school(info[0])
    a, b = year_range(year)
    raw = neis_all("SchoolSchedule", {"ATPT_OFCDC_SC_CODE": office, "SD_SCHUL_CODE": school,
                                      "AA_FROM_YMD": a, "AA_TO_YMD": b}) if KEY else \
        neis_schedule_cursor(office, school, a, b)
    rows = [to_row(r) for r in raw if KEEP_ROW.search(r["EVENT_NM"])]
    merge_by_school(ypath(year, "schools", office), SCHOOL_COLS, [s], {school}, key=lambda r: r["school_code"])
    merge_by_school(ypath(year, "rows", office), ROW_COLS, rows, {school},
                    key=lambda r: (r["school_code"], r["date"], r["event"]))
    print(f"{year} {office} {s['name']}: 학사일정 {len(raw)}행 중 {len(rows)}행 저장")


def fetch_office(year: int, office: str, course: str) -> None:
    if not KEY:
        raise SystemExit("교육청 단위 수집에는 NEIS_API_KEY가 필요합니다. 학교 하나는 --school로 받을 수 있습니다.")
    info = neis_all("schoolInfo", {"ATPT_OFCDC_SC_CODE": office, "SCHUL_KND_SC_NM": course})
    schools = [to_school(r) for r in info]
    codes = {s["school_code"] for s in schools}
    a, b = year_range(year)
    # 학사일정 API는 학교 코드가 필수다. 학교마다 1년치를 한 번(최대 1,000행)에 받는다.
    # 학교 네 곳씩 동시에 받는다(학교 하나씩이면 전국 고등학교에 한 시간 넘게 걸린다).
    raw, failed = [], []

    def one(sc):
        return neis_all("SchoolSchedule", {"ATPT_OFCDC_SC_CODE": office, "SD_SCHUL_CODE": sc["school_code"],
                                           "AA_FROM_YMD": a, "AA_TO_YMD": b})

    with ThreadPoolExecutor(max_workers=4) as pool:
        futs = {pool.submit(one, sc): sc for sc in schools}
        for i, f in enumerate(as_completed(futs), 1):
            sc = futs[f]
            try:
                raw += f.result()
            except Exception as e:  # noqa: BLE001
                failed.append(sc["school_code"])
                print(f"  실패 {sc['school_code']} {sc['name']}: {e}", file=sys.stderr)
            if i % 100 == 0:
                print(f"  {office} {i}/{len(schools)}", flush=True)
    codes -= set(failed)  # 실패한 학교는 지난 자료를 그대로 둔다
    schools = [s for s in schools if s["school_code"] in codes]
    rows = [to_row(r) for r in raw if KEEP_ROW.search(r["EVENT_NM"])]
    merge_by_school(ypath(year, "schools", office), SCHOOL_COLS, schools, codes, key=lambda r: r["school_code"])
    merge_by_school(ypath(year, "rows", office), ROW_COLS, rows, codes,
                    key=lambda r: (r["school_code"], r["date"], r["event"]))
    print(f"{year} {office}: 학교 {len(schools)}곳, 학사일정 {len(raw)}행 중 {len(rows)}행 저장, 실패 {len(failed)}곳", flush=True)


def cmd_fetch(a) -> int:
    years = a.year or [school_year_of(today())]
    for y in years:
        if a.office:
            for course in a.course or ["고등학교"]:
                for o in a.office:
                    fetch_office(y, o, course)
        if a.school:
            for s in a.school:
                fetch_school(y, find_office(s), s)
        if a.watch:
            for r in read_csv(ROOT / "watch.csv"):
                fetch_school(y, r["office_code"], r["school_code"])
        derive_year(y)
    return 0


# ---------------- derive ----------------
EXAM_EXCLUDE = re.compile(r"모의|학력|수능|수학능력|진단|체력|체격|건강|실기|면접|논술|검정|자격|대비|준비|성적|결과|확인|발표|이의|채점|감독|시간표|공지|평가회|계획|연수|수행|원서|추가|재시험|결시|영어듣기|듣기평가|선발|입학|전형")
EXAM_WORD = r"(?:지필|정기|고사|시험|평가)"
NUM = re.compile(r"(?:제\s*)?([1-4])\s*(?:차|회)\s*" + EXAM_WORD + r"|(?:지필|정기)\D{0,6}([1-4])\s*(?:차|회)")
MID = re.compile(r"중간")
FIN = re.compile(r"기말|학기\s*말\s*" + EXAM_WORD)
GENERIC_EXAM = re.compile(r"지필|정기\s*(?:고사|시험|평가)|고사")
BREAK = re.compile(r"방학")
BREAK_EXCLUDE = re.compile(r"방학\s*식|방학\s*중|방학\s*전|방학\s*계획|방학\s*과제|보충|방과후|캠프|특강|돌봄|준비|회의|직원|연수|안내|신청")
NAME_GRADES = re.compile(r"(\d(?:\s*[,·~\-]\s*\d)*)\s*학년|\((\d(?:\s*[,·]\s*\d)*)\)")
START = re.compile(r"개학")
TERM_IN_NAME = re.compile(r"([12])\s*학기")


def classify(event: str) -> str | None:
    if START.search(event) and not BREAK.search(event):
        return "school_start"
    if BREAK.search(event):
        if BREAK_EXCLUDE.search(event):
            return None
        if re.search(r"여름|하계", event):
            return "summer_break"
        if re.search(r"겨울|동계", event):
            return "winter_break"
        if re.search(r"학년\s*말|봄", event):
            return "spring_break"
        return "break"
    if EXAM_EXCLUDE.search(event):
        return None
    if MID.search(event):
        return "midterm"
    if FIN.search(event):
        return "final"
    m = NUM.search(event)  # '1차 정기시험', '제2회 지필평가'. 3·4회는 2학기의 중간·기말로 본다
    if m:
        return "midterm" if int(m.group(1) or m.group(2)) % 2 else "final"
    if FIN.search(event):
        return "final"
    if GENERIC_EXAM.search(event):
        return "exam"
    return None


def name_grades(event: str) -> str:
    """행사명에 학년이 적혀 있으면 그 학년('3학년', '(1,2학년)', '(3)', '1~2학년')."""
    m = NAME_GRADES.search(event)
    if not m:
        return ""
    g = m.group(1) or m.group(2)
    if "~" in g or "-" in g:
        a, b = re.split(r"\s*[~\-]\s*", g)[:2]
        return "".join(str(i) for i in range(int(a), int(b) + 1))
    return "".join(sorted(set(re.findall(r"\d", g))))


def d(s: str) -> dt.date:
    return dt.date.fromisoformat(s)


def term_of(date: dt.date, names: list[str]) -> int:
    for n in names:
        m = NUM.search(n)
        if m and int(m.group(1) or m.group(2)) >= 3:
            return 2
    for n in names:
        m = TERM_IN_NAME.search(n)
        if m:
            return int(m.group(1))
    return 1 if 3 <= date.month <= 8 else 2


def clusters(items: list[tuple[dt.date, dict]], gap: int) -> list[list[tuple[dt.date, dict]]]:
    out: list[list] = []
    for it in sorted(items, key=lambda x: x[0]):
        if out and (it[0] - out[-1][-1][0]).days <= gap:
            out[-1].append(it)
        else:
            out.append([it])
    return out


def ev(school, year, kind, term, cl, label=None, end=None, source="neis") -> dict:
    s, e = cl[0][0], end or cl[-1][0]
    named = {name_grades(r["event"]) for _, r in cl}
    grades = named.pop() if len(named) == 1 and "" not in named else "".join(sorted(set("".join(r["grades"] for _, r in cl))))
    names = Counter(r["event"] for _, r in cl)
    return {"school_code": school, "year": year, "kind": kind, "term": term or "", "start": s.isoformat(),
            "end": e.isoformat(), "days": len({x for x, _ in cl}) if not end else (e - s).days + 1,
            "grades": grades, "label": label or names.most_common(1)[0][0], "source": source}


def derive_school(school: str, year: int, rows: list[dict]) -> list[dict]:
    by: dict[str, list] = defaultdict(list)
    for r in rows:
        k = classify(r["event"])
        if k:
            by[k].append((d(r["date"]), r))
    starts = sorted({x for x, _ in by.get("school_start", [])})
    out = []

    # 고사: 학기별로 묶고, 중간·기말이 이름에 없으면 학기 안의 순서로 정한다.
    exams: dict[int, list] = defaultdict(list)
    for kind in ("midterm", "final", "exam"):
        groups: dict[str, list] = defaultdict(list)
        for x, r in by.get(kind, []):
            groups[name_grades(r["event"])].append((x, r))
        for cl in (c for g in groups.values() for c in clusters(g, gap=4)):
            t = term_of(cl[0][0], [r["event"] for _, r in cl])
            exams[t].append((kind, cl))
    for t, lst in exams.items():
        lst.sort(key=lambda x: x[1][0][0])
        named = [k for k, _ in lst if k != "exam"]
        for i, (kind, cl) in enumerate(lst):
            if kind == "exam":
                if "midterm" in named and "final" not in named:
                    kind = "final"
                elif "final" in named and "midterm" not in named:
                    kind = "midterm"
                elif len(lst) >= 2:
                    kind = "midterm" if i == 0 else "final"
                else:
                    kind = "final"
            out.append(ev(school, year, kind, t, cl))

    # 방학: 이름이 없는 '방학'은 달로 정한다. 하루짜리 표시는 다음 개학 전날까지로 본다.
    brk: dict[str, list] = defaultdict(list)
    for kind in ("summer_break", "winter_break", "spring_break"):
        brk[kind] += by.get(kind, [])
    for cl in clusters(by.get("break", []), gap=7):  # 이름 없는 '방학'은 묶은 뒤 시작한 달로 정한다
        m = cl[0][0].month
        brk["summer_break" if 5 <= m <= 9 else "spring_break" if m == 2 else "winter_break"] += cl
    for kind, items in brk.items():
        for cl in clusters(items, gap=7):
            end = None
            span = (cl[-1][0] - cl[0][0]).days
            if span < 7:
                nxt = next((s for s in starts if s > cl[-1][0] and (s - cl[0][0]).days <= 80), None)
                if nxt:
                    end = nxt - dt.timedelta(days=1)
            out.append(ev(school, year, kind, "", cl, end=end))
    # 같은 학기 같은 종류가 여러 개면(학년별로 날짜가 다른 경우) 그대로 둔다. 화면에서 모두 보여 준다.
    return sorted(out, key=lambda e: (e["start"], e["kind"]))


def apply_corrections(year: int, events: list[dict]) -> list[dict]:
    corr = [c for c in read_csv(ROOT / "corrections" / f"{year}.csv")]
    if not corr:
        return events
    key = lambda e: (e["school_code"], e["kind"], str(e.get("term") or ""))  # noqa: E731
    touched = {key(c) for c in corr}
    out = [e for e in events if key(e) not in touched]
    for c in corr:
        if c["action"] == "delete":
            continue
        s, e = d(c["start"]), d(c["end"])
        out.append({"school_code": c["school_code"], "year": year, "kind": c["kind"], "term": c.get("term") or "",
                    "start": c["start"], "end": c["end"], "days": (e - s).days + 1, "grades": c.get("grades") or "",
                    "label": c.get("note") or KINDS[c["kind"]]["label"], "source": "correction"})
    return out


def derive_year(year: int) -> None:
    for p in sorted((DATA / str(year) / "rows").glob("*.csv")):
        office = p.stem
        rows = read_csv(p)
        by: dict[str, list] = defaultdict(list)
        for r in rows:
            by[r["school_code"]].append(r)
        events = [e for s, rs in by.items() for e in derive_school(s, year, rs)]
        events = [e for e in apply_corrections(year, events)
                  if e["school_code"] in by or e["source"] == "correction"]
        write_csv(ypath(year, "events", office), EVENT_COLS, sorted(events, key=lambda e: (e["school_code"], e["start"])))
        print(f"{year} {office}: 학교 {len(by)}곳, 일정 {len(events)}건")
    meta = DATA / str(year) / "meta.json"
    meta.write_text(json.dumps({"schema_version": SCHEMA_VERSION, "rules_version": RULES_VERSION, "year": year, "derived": today().isoformat()},
                               ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def data_years() -> list[int]:
    return sorted(int(p.name) for p in DATA.iterdir() if p.name.isdigit()) if DATA.exists() else []


def cmd_derive(a) -> int:
    for y in a.year or data_years():
        derive_year(y)
    return 0


# ---------------- check ----------------
def cmd_check(a) -> int:
    errs = []
    date = re.compile(r"^\d{4}-\d{2}-\d{2}$")
    for p in sorted(ROOT.glob("corrections/[0-9]*.csv")):   # 학년도 정정 파일만(subjects.csv, schools.csv는 check_tables)
        rows = read_csv(p)
        if rows and list(rows[0].keys()) != CORR_COLS:
            errs.append(f"{p.name}: 열 이름은 {','.join(CORR_COLS)} 이어야 합니다")
            continue
        for i, r in enumerate(rows, 2):
            where = f"{p.name}:{i}"
            if not re.fullmatch(r"\d{7}", r["school_code"]):
                errs.append(f"{where}: school_code는 숫자 7자리")
            if r["kind"] not in KINDS:
                errs.append(f"{where}: kind는 {', '.join(KINDS)} 가운데 하나")
            if r["action"] not in ("set", "delete"):
                errs.append(f"{where}: action은 set 또는 delete")
            if r["action"] == "set":
                if not (date.match(r["start"]) and date.match(r["end"])) or r["start"] > r["end"]:
                    errs.append(f"{where}: start, end는 YYYY-MM-DD이고 start ≤ end")
                elif school_year_of(d(r["start"])) != int(p.stem):
                    errs.append(f"{where}: 날짜가 {p.stem}학년도(3월~다음 해 2월) 밖입니다")
            if r["kind"] in ("midterm", "final") and r["term"] not in ("1", "2"):
                errs.append(f"{where}: 고사는 term이 1 또는 2")
            if not r["github"]:
                errs.append(f"{where}: github(정정한 사람의 GitHub 아이디)를 적어 주세요")
    check_tables(errs)
    for e in errs:
        print(f"::error::{e}")
    print("검사 통과" if not errs else f"오류 {len(errs)}건")
    return 1 if errs else 0


def check_tables(errs: list[str]) -> None:
    """선생님이 PR로 고치는 표 두 개(corrections/subjects.csv, corrections/schools.csv)를 검사한다."""
    p = ROOT / "corrections" / "subjects.csv"
    rows, seen = read_csv(p), set()
    if rows and list(rows[0].keys()) != SUBJECT_COLS:
        errs.append(f"{p.name}: 열 이름은 {','.join(SUBJECT_COLS)} 이어야 합니다")
        rows = []
    for i, r in enumerate(rows, 2):
        where, w = f"{p.name}:{i}", r["word"]
        if not w or w != w.strip() or "," in w:
            errs.append(f"{where}: word는 과목 이름에 들어가는 낱말 하나(앞뒤 빈칸 없이)")
        if w in seen:
            errs.append(f"{where}: '{w}'가 이미 위에 있습니다")
        seen.add(w)
        if r["action"] not in ("include", "exclude"):
            errs.append(f"{where}: action은 include 또는 exclude")
        if not r["reason"].strip():
            errs.append(f"{where}: reason(이유)을 적어 주세요")
        if not r["github"].strip():
            errs.append(f"{where}: github(고친 사람의 GitHub 아이디)를 적어 주세요")
    # 검토를 돕도록 회원 학교 시간표의 과목 이름이 어떻게 나뉘는지 보여 준다
    names = set()
    for f in PROFILES.glob("*.json"):
        x = json.loads(f.read_text(encoding="utf-8"))
        if isinstance(x, dict):
            names |= {n for c in (x.get("curriculum") or {}).values() for g in c["grades"].values() for n, *_ in g["subjects"]}
    rule = {a: [r["word"] for r in rows if r["action"] == a] for a in ("include", "exclude")}
    hit = sorted(n for n in names if any(w in n for w in rule["include"]))
    out = [n for n in hit if any(w in n for w in rule["exclude"])]
    print(f"정보 계열 과목: 회원 학교 시간표의 과목 이름 {len(hit) - len(out)}개. include 낱말이 있지만 빼는 과목 {len(out)}개: {', '.join(out)}")

    p = ROOT / "corrections" / "schools.csv"
    rows, seen = read_csv(p), set()
    if rows and list(rows[0].keys()) != EXTRA_SCHOOL_COLS:
        errs.append(f"{p.name}: 열 이름은 {','.join(EXTRA_SCHOOL_COLS)} 이어야 합니다")
        return
    sidos = {s[1].split(" ")[0] for s in json.loads((ROOT / "web" / "geo" / "schools.json").read_text(encoding="utf-8"))["schools"]}
    known = {(r["school_code"]) for y in data_years() for f in (DATA / str(y) / "schools").glob("*.csv") for r in read_csv(f)}
    for i, r in enumerate(rows, 2):
        where = f"{p.name}:{i}"
        if not re.fullmatch(r"\d{7}", r["school_code"]):
            errs.append(f"{where}: school_code는 나이스 학교 코드 숫자 7자리")
        elif r["school_code"] in seen:
            errs.append(f"{where}: {r['school_code']}가 이미 위에 있습니다")
        elif r["school_code"] in known:
            errs.append(f"{where}: {r['school_code']}는 이미 나이스 학교 목록에 있어 더하지 않아도 됩니다")
        seen.add(r["school_code"])
        if r["office_code"] not in OFFICES:
            errs.append(f"{where}: office_code는 교육청 코드({', '.join(OFFICES)})")
        if r["course"] not in ("고등학교", "중학교"):
            errs.append(f"{where}: course는 고등학교 또는 중학교")
        if not r["name"].strip():
            errs.append(f"{where}: name(학교 이름)을 적어 주세요")
        if r["sido"] not in sidos:
            errs.append(f"{where}: sido는 시도 이름 전체(예: 서울특별시)")
        if not r["sigungu"].strip():
            errs.append(f"{where}: sigungu(시군구)를 적어 주세요")
        try:
            ok = 32 < float(r["lat"]) < 39.5 and 124 < float(r["lng"]) < 132
        except ValueError:
            ok = False
        if not ok:
            errs.append(f"{where}: lat, lng는 우리나라 안의 위도·경도(예: 37.55565, 127.04216)")
        if not r["github"].strip():
            errs.append(f"{where}: github(고친 사람의 GitHub 아이디)를 적어 주세요")


# ---------------- profiles ----------------
# 회원 학교 정보: 나이스 학교기본정보, 학급정보, 시간표에서 학년별 학급 수와 편성 과목(주당 시간)을 만든다.
PROFILES = DATA / "profiles"


def member_schools() -> list[tuple[str, str]]:
    """회원 학교 지도 등록 서버(web/config.js의 REGISTER_API)에서 학교 이름과 지역을 받는다."""
    m = re.search(r'REGISTER_API\s*=\s*"([^"]+)"', (ROOT / "web" / "config.js").read_text(encoding="utf-8"))
    if not m:
        return []
    with urllib.request.urlopen(m.group(1), timeout=60) as r:
        d = json.load(r)
    return [(s[0], s[1]) for s in d.get("schools", [])]


def school_lookup(year: int) -> dict:
    """(학교 이름, 시군구) → 학교 행. 학년도 폴더의 schools CSV를 모두 읽는다."""
    out = {}
    for p in sorted((DATA / str(year) / "schools").glob("*.csv")):
        for r in read_csv(p):
            out[(r["name"], r["sigungu"])] = r
            out.setdefault((r["name"], ""), r)
    # 위 목록에 없는 학교(나이스 각종학교로 분류하는 온라인학교 등). 선생님이 corrections/schools.csv에 더한다
    for r in read_csv(ROOT / "corrections" / "schools.csv"):
        out.setdefault((r["name"], r["sigungu"]), r)
        out.setdefault((r["name"], ""), r)
    return out


def week_dates(monday: dt.date) -> tuple[str, str]:
    return monday.strftime("%Y%m%d"), (monday + dt.timedelta(days=4)).strftime("%Y%m%d")


def next_monday(d0: dt.date) -> dt.date:
    return d0 + dt.timedelta(days=(7 - d0.weekday()) % 7)


def timetable_week(endpoint: str, office: str, code: str, year: int, sem: int, monday: dt.date) -> list[dict]:
    a, b = week_dates(monday)
    return neis_all(endpoint, {"ATPT_OFCDC_SC_CODE": office, "SD_SCHUL_CODE": code, "AY": year, "SEM": sem,
                               "TI_FROM_YMD": a, "TI_TO_YMD": b})


CCA = re.compile(r"자율|자치|동아리|봉사|진로활동|창체|창의적")
# 시간표에 들어오는 휴일·휴업일. 수업이 아니므로 편성에서 빼고, 이런 날이 있는 주는 고르지 않는다.
OFF = re.compile(r"휴업|휴일|공휴|대체|추석|설날|명절|방학|재량|개교기념|선거|어린이날|성탄|기독탄신|부처님|석가|광복절|개천절|한글날|현충일|삼일절|3[·.]?1절|신정|근로자의 날|노동절|시험|고사|평가")


def norm_subject(x) -> str:
    """'[보강]통합과학1' → '통합과학1', '체육한마당자율·자치활동' → '자율·자치활동'."""
    s = re.sub(r"\s+", " ", str(x or "")).strip().lstrip("-").strip()
    s = re.sub(r"^\[[^\]]*\]\s*", "", s)
    if re.search(r"자율|자치", s):
        return "자율·자치활동"
    for k in ("동아리활동", "봉사활동", "진로활동"):
        if k in s:
            return k
    return s


def event_share(cur: dict) -> float:
    """창의적 체험활동(행사 포함)이 차지하는 비율. 행사가 적은 주를 고를 때 사용한다."""
    tot = sum(sum(t[1] * t[2] for t in g["subjects"]) for g in cur.values()) or 1
    cca = sum(sum(t[1] * t[2] for t in g["subjects"] if CCA.search(t[0])) for g in cur.values())
    return cca / tot


def curriculum_of(rows: list[dict]) -> dict:
    """시간표 한 주 → 학년별 [과목, 반 평균 주당 시간, 그 과목이 있는 반 수, 반 수]."""
    by, seen = {}, set()
    for r in rows:
        k = (r.get("ALL_TI_YMD"), r.get("GRADE"), r.get("CLASS_NM"), r.get("PERIO"))
        if k in seen:   # 같은 교시가 두 번 오면 한 번만 센다
            continue
        seen.add(k)
        subj = norm_subject(r.get("ITRT_CNTNT"))
        g, c = str(r.get("GRADE") or ""), str(r.get("CLASS_NM") or "")
        if not subj or not g or not c:
            continue
        x = by.setdefault(g, {"classes": set(), "subj": {}, "off": 0})
        x["classes"].add(c)
        if OFF.search(subj):
            x["off"] += 1
            continue
        s = x["subj"].setdefault(subj, {"n": 0, "cls": set()})
        s["n"] += 1
        s["cls"].add(c)
    out = {}
    for g, x in sorted(by.items()):
        n = len(x["classes"])
        # 시간은 그 과목을 듣는 반의 평균 주당 시간(선택 과목은 일부 반만 듣는다)
        subj = sorted(([k, round(v["n"] / len(v["cls"]), 1), len(v["cls"])] for k, v in x["subj"].items()),
                      key=lambda t: (CCA.search(t[0]) is not None, -t[2], -t[1], t[0]))
        out[g] = {"classes": n, "periods": round(sum(v["n"] for v in x["subj"].values()) / n, 1), "off": round(x["off"] / n, 1), "subjects": subj}
    return out


def good_week(cur: dict, classes: dict) -> bool:
    """학년마다 반 평균 20교시 이상이면 정상 수업 주로 본다(고사·방학 주를 피한다)."""
    return bool(cur) and all(cur.get(g, {}).get("periods", 0) >= 20 for g in classes)


def build_profile(r: dict, year: int) -> dict:
    office, code = r["office_code"], r["school_code"]
    info = (neis("schoolInfo", {"ATPT_OFCDC_SC_CODE": office, "SD_SCHUL_CODE": code})[0] or [{}])[0]
    cls_rows = neis_all("classInfo", {"ATPT_OFCDC_SC_CODE": office, "SD_SCHUL_CODE": code, "AY": year})
    classes, depts, seen = {}, {}, set()
    for c in cls_rows:
        g = str(c.get("GRADE") or "")
        if not g or (g, c.get("CLASS_NM"), c.get("DDDEP_NM")) in seen:
            continue
        seen.add((g, c.get("CLASS_NM"), c.get("DDDEP_NM")))
        classes[g] = classes.get(g, 0) + 1
        dep = (c.get("DDDEP_NM") or "").strip()
        if dep:
            depts[dep] = depts.get(dep, 0) + 1
    endpoint = "misTimetable" if r["course"] == "중학교" else "hisTimetable"
    t = today()
    cur = {}
    for sem, start in ((1, dt.date(year, 5, 11)), (2, dt.date(year, 9, 14))):
        monday = next_monday(start)
        best = None   # 후보 네 주 가운데 수업이 다 차 있고 행사가 가장 적은 주
        for k in range(4):
            m = monday + dt.timedelta(days=7 * k)
            if m + dt.timedelta(days=4) > t:
                break
            got = curriculum_of(timetable_week(endpoint, office, code, year, sem, m))
            if not got:
                continue
            off = sum(g.get("off", 0) for g in got.values())
            score = (not good_week(got, classes), off > 0, event_share(got))
            if best is None or score < best[0]:
                best = (score, m, got)
        if best:
            _, m, got = best
            cur[str(sem)] = {"week": f"{m.isoformat()}~{(m + dt.timedelta(days=4)).isoformat()}", "grades": got}
    return {
        "code": code, "office": office, "name": r["name"], "course": r["course"], "year": year, "updated": today().isoformat(),
        "info": {"type": info.get("HS_SC_NM") or r.get("hs_type") or "", "track": info.get("HS_GNRL_BUSNS_SC_NM") or r.get("hs_track") or "",
                 "found": info.get("FOND_SC_NM") or r.get("found") or "", "coedu": info.get("COEDU_SC_NM") or r.get("coedu") or "",
                 "address": " ".join(x.strip() for x in [info.get("ORG_RDNMA") or "", (info.get("ORG_RDNDA") or "").lstrip(", ")] if x.strip()),
                 "tel": info.get("ORG_TELNO") or "", "homepage": info.get("HMPG_ADRES") or "", "founded": info.get("FOND_YMD") or ""},
        "classes": classes, "depts": depts, "curriculum": cur,
    }


def cmd_profiles(a) -> int:
    year = a.year or school_year_of(today())
    look = school_lookup(year)
    targets = []
    if a.school:
        rows = {r["school_code"]: r for r in look.values()}
        targets = [rows[c] for c in a.school if c in rows]
    else:
        for name, region in member_schools():
            if region.split(" ")[0] == "해외":   # 해외 학교는 나이스에 없다
                continue
            sg = " ".join(region.split(" ")[1:])
            r = look.get((name, sg)) or look.get((name, ""))
            if r:
                targets.append(r)
            else:
                print(f"  학교를 찾지 못했습니다: {name} {region}", file=sys.stderr)
    PROFILES.mkdir(parents=True, exist_ok=True)
    index = []
    if a.new:
        # 새로 등록한 학교만: 목록에 없거나 파일이 없는 학교만 나이스에서 받고, 등록이 지워진 학교는 목록에서 뺀다.
        idx = PROFILES / "index.json"
        old = json.loads(idx.read_text(encoding="utf-8")) if idx.exists() else []
        want = {r["school_code"] for r in targets}
        index = [x for x in old if x["code"] in want and (PROFILES / f"{x['code']}.json").exists()]
        have = {x["code"] for x in index}
        dropped = len(old) - len(index)
        targets = [r for r in targets if r["school_code"] not in have]
        if not targets and not dropped:
            print("새로 등록한 학교 없음")
            return 0
    for r in targets:
        try:
            p = build_profile(r, year)
        except Exception as e:  # noqa: BLE001
            print(f"  실패 {r['school_code']} {r['name']}: {e}", file=sys.stderr)
            old = PROFILES / f"{r['school_code']}.json"
            if not old.exists():
                continue
            p = json.loads(old.read_text(encoding="utf-8"))
        (PROFILES / f"{r['school_code']}.json").write_text(json.dumps(p, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        index.append({"code": p["code"], "name": p["name"], "office": p["office"], "sido": r.get("sido", ""), "sigungu": r.get("sigungu", ""),
                      "course": p["course"]})
        print(f"  {p['name']}: 학급 {sum(p['classes'].values())}개, 편성 {', '.join(p['curriculum']) or '없음'}학기", flush=True)
    if not a.school:   # 회원 학교 전체(또는 새 학교)를 다룰 때만 목록을 바꾼다
        (PROFILES / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"회원 학교 정보 {len(index)}곳")
    return 0



# 정보 계열 과목: 이름에 include 낱말이 하나라도 있고 exclude 낱말이 하나도 없는 과목.
# 낱말은 corrections/subjects.csv에 있고 선생님이 PR로 고친다. 화면(web/school.js)은 사이트를 만들 때 쓰는 data/info-rule.json을 읽는다.
def info_rule() -> dict:
    rows = read_csv(ROOT / "corrections" / "subjects.csv")
    return {a: [r["word"] for r in rows if r["action"] == a] for a in ("include", "exclude")}


INFO_RULE = info_rule()


def is_info(name: str) -> bool:
    return any(w in name for w in INFO_RULE["include"]) and not any(w in name for w in INFO_RULE["exclude"])


def info_of(p: dict) -> dict:
    """학기 → 학년 → [[과목, 주당 시간, 듣는 반 수, 그 학년 학급 수]] (정보 계열만)"""
    out = {}
    for sem, c in (p.get("curriculum") or {}).items():
        for g, x in c["grades"].items():
            subs = [[n, h, k, x["classes"]] for n, h, k in x["subjects"] if is_info(n)]
            if subs:
                out.setdefault(sem, {})[g] = subs
    return out


def info_summary() -> list[dict]:
    """회원 학교 전체의 정보 교육과정 요약(대시보드가 사용한다)"""
    idx = PROFILES / "index.json"
    rows = json.loads(idx.read_text(encoding="utf-8")) if idx.exists() else []
    out = []
    for r in rows:
        f = PROFILES / f"{r['code']}.json"
        if not f.exists():
            continue
        p = json.loads(f.read_text(encoding="utf-8"))
        out.append({"code": p["code"], "name": p["name"], "sido": r.get("sido", ""), "sigungu": r.get("sigungu", ""),
                    "course": p["course"], "hs": (p.get("info") or {}).get("type", ""), "year": p["year"], "classes": p["classes"], "info": info_of(p),
                    "weeks": {s: c["week"] for s, c in (p.get("curriculum") or {}).items()},
                    # 시간표가 있는 학기·학년(교육과정 현황의 비율 분모)
                    "have": {s: sorted(c["grades"]) for s, c in (p.get("curriculum") or {}).items()}, "updated": p.get("updated", "")})
    return out


# ---------------- site ----------------
def cmd_site(a) -> int:
    out = Path(a.out)
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(ROOT / "web", out)
    # 브라우저가 지난 스크립트를 쓰지 않도록 js·css 주소에 내용 해시를 붙인다
    stamp = hashlib.sha1(b"".join(f.read_bytes() for f in sorted((ROOT / "web").glob("*.[jc]s*")))).hexdigest()[:8]
    # 선생님이 PR로 고치는 표를 화면용 파일로 만든다: 정보 계열 낱말, 위치 자료에 없는 학교(등록 검색에 더한다)
    (out / "data").mkdir(parents=True, exist_ok=True)
    (out / "data" / "info-rule.json").write_text(json.dumps(INFO_RULE, ensure_ascii=False), encoding="utf-8")
    extra = [[r["name"], f"{r['sido']} {r['sigungu']}", float(r["lat"]), float(r["lng"]), r["course"][0]]
             for r in read_csv(ROOT / "corrections" / "schools.csv")]
    (out / "geo" / "schools-extra.json").write_text(json.dumps({"schools": extra}, ensure_ascii=False), encoding="utf-8")
    for page in out.glob("*.html"):
        html = re.sub(r'((?:src|href)=")((?!https?:)[\w./-]+\.(?:js|css))"', rf'\g<1>\g<2>?v={stamp}"', page.read_text(encoding="utf-8"))
        page.write_text(html, encoding="utf-8")
    index = {"schema_version": SCHEMA_VERSION, "generated": today().isoformat(), "kinds": KINDS, "offices": OFFICES,
             "years": {}}
    for y in data_years():
        ydir = DATA / str(y)
        offices = {}
        for p in sorted((ydir / "schools").glob("*.csv")):
            office = p.stem
            schools = read_csv(p)
            events = read_csv(ypath(y, "events", office))
            idx = {s["school_code"]: i for i, s in enumerate(schools)}
            compact = {
                "schools": [[s["school_code"], s["name"], s["course"], s["hs_type"], s["hs_track"], s["sigungu"], s["found"]]
                            for s in schools],
                "events": [[idx[e["school_code"]], e["kind"], int(e["term"]) if e["term"] else 0, e["start"], e["end"],
                            e["grades"], e["label"], 1 if e["source"] == "correction" else 0]
                           for e in events if e["school_code"] in idx],
            }
            (out / "data" / str(y)).mkdir(parents=True, exist_ok=True)
            (out / "data" / str(y) / f"{office}.json").write_text(json.dumps(compact, ensure_ascii=False, separators=(",", ":")),
                                                                  encoding="utf-8")
            offices[office] = {"schools": len(schools), "events": len(compact["events"])}
        index["years"][y] = offices
    (out / "data" / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
    if PROFILES.exists():
        shutil.copytree(PROFILES, out / "data" / "profiles", dirs_exist_ok=True)
        (out / "data" / "profiles" / "info.json").write_text(json.dumps(info_summary(), ensure_ascii=False, separators=(",", ":")),
                                                             encoding="utf-8")
    (out / ".nojekyll").write_text("", encoding="utf-8")
    print(f"생성 완료: {out} (학년도 {', '.join(map(str, index['years']))})")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch")
    f.add_argument("--year", type=int, action="append")
    f.add_argument("--office", action="append")
    f.add_argument("--school", action="append")
    f.add_argument("--watch", action="store_true")
    f.add_argument("--course", action="append", help="학교급(고등학교, 중학교). 여러 번 줄 수 있다. 기본은 고등학교")
    f.set_defaults(fn=cmd_fetch)
    pr = sub.add_parser("profiles", help="회원 학교의 학급 수와 편성 과목")
    pr.add_argument("--year", type=int)
    pr.add_argument("--school", action="append", help="학교 코드(시험용). 주면 목록 파일은 바꾸지 않는다")
    pr.add_argument("--new", action="store_true", help="새로 등록한 학교만 받는다(이미 받은 학교는 다시 받지 않는다)")
    pr.set_defaults(fn=cmd_profiles)
    g = sub.add_parser("derive")
    g.add_argument("--year", type=int, action="append")
    g.set_defaults(fn=cmd_derive)
    s = sub.add_parser("site")
    s.add_argument("--out", default="_site")
    s.set_defaults(fn=cmd_site)
    c = sub.add_parser("check")
    c.set_defaults(fn=cmd_check)
    a = ap.parse_args()
    return a.fn(a)


if __name__ == "__main__":
    sys.exit(main())
