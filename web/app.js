// 학사일정 캘린더. 데이터: data/index.json, data/<학년도>/<교육청>.json
const $ = (s) => document.querySelector(s);
const WD = ["일", "월", "화", "수", "목", "금", "토"];
const COLS = [
  { kind: "midterm", term: 1, label: "1학기 중간" },
  { kind: "final", term: 1, label: "1학기 기말" },
  { kind: "summer_break", term: 0, label: "여름방학" },
  { kind: "midterm", term: 2, label: "2학기 중간" },
  { kind: "final", term: 2, label: "2학기 기말" },
  { kind: "winter_break", term: 0, label: "겨울방학" },
  { kind: "spring_break", term: 0, label: "학년말 방학" },
];
const state = {
  index: null, data: null, year: null, office: null, sigungu: "", course: "general", q: "", onlyMembers: false, members: null,
  kinds: new Set(["midterm", "final"]), view: "days", sort: null, day: null,
  mine: new Set(JSON.parse(localStorage.getItem("myschools") || "[]")),
};
const cache = {};
// 시도교육청 → 회원 등록 주소의 시도 이름
const OFFICE_SIDO = { B10: "서울특별시", C10: "부산광역시", D10: "대구광역시", E10: "인천광역시", F10: "전남광주통합특별시",
  G10: "대전광역시", H10: "울산광역시", I10: "세종특별자치시", J10: "경기도", K10: "강원특별자치도", M10: "충청북도",
  N10: "충청남도", P10: "전북특별자치도", Q10: "전남광주통합특별시", R10: "경상북도", S10: "경상남도", T10: "제주특별자치도" };
const SIDO_ALIAS = { "광주광역시": "전남광주통합특별시", "전라남도": "전남광주통합특별시", "강원도": "강원특별자치도", "전라북도": "전북특별자치도" };
const COURSE = {
  general: (s) => s.course === "고등학교" && s.track === "일반계",
  high: (s) => s.course === "고등학교",
  middle: (s) => s.course === "중학교",
  all: () => true,
};
// 일정 종류별 색(myschool.js의 KC). 칸 색은 그날 가장 많은 일정 종류, 진하기는 학교 비율.
const KC = window.MySchool.KC;
const ramp = (r, kind) => {
  if (!r) return "";
  const a = 0.14 + 0.78 * Math.pow(r, 0.7);
  return `background:rgba(${(KC[kind] || KC.midterm).rgb},${a.toFixed(3)})`;
};
const topKind = (counts) => Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const D = (s) => new Date(s + "T00:00:00");
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const md = (s) => { const d = D(s); return `${d.getMonth() + 1}.${d.getDate()}(${WD[d.getDay()]})`; };
const gradesText = (g, course) => {
  const all = course === "고등학교" || course === "중학교" ? "123" : "123456";
  return !g || g === all ? "" : g.split("").join("·") + "학년";
};

async function load() {
  state.index = await (await fetch("data/index.json")).json();
  const p = new URLSearchParams(location.search);
  const years = Object.keys(state.index.years).sort().reverse();
  const now = new Date();
  const cur = String(now.getMonth() >= 2 ? now.getFullYear() : now.getFullYear() - 1);
  state.year = p.get("y") && years.includes(p.get("y")) ? p.get("y") : years.includes(cur) ? cur : years[0];
  $("#year").innerHTML = years.map((y) => `<option value="${y}">${y}학년도</option>`).join("");
  $("#year").value = state.year;
  state.office = p.get("o") || null;
  state.sigungu = p.get("s") || "";
  if (p.get("k")) state.kinds = new Set(p.get("k").split(","));
  if (p.get("c") && COURSE[p.get("c")]) state.course = p.get("c");
  $("#course").value = state.course;
  if (p.get("v")) state.view = p.get("v");
  loadMembers();
  // 회원 학교 지도에 등록한 학교가 있으면 그 시도를 먼저 열고 우리 학교로 표시한다.
  const me = window.MySchool.member();
  if (me) {
    const info = await window.MySchool.render($("#myschool"), { year: state.year, member: me });
    if (info) {
      if (!p.get("o")) state.office = info.office;
      if (!state.mine.has(info.code)) { state.mine.add(info.code); localStorage.setItem("myschools", JSON.stringify([...state.mine])); }
    }
  }
  $("#generated").textContent = `정리한 날 ${state.index.generated} · 데이터 구조 버전 ${state.index.schema_version}`;
  renderKinds();
  setView(state.view);
  await changeYear();
}

function offices() {
  return Object.keys(state.index.years[state.year] || {}).sort();
}

async function changeYear() {
  const os = offices();
  const total = os.reduce((a, o) => a + state.index.years[state.year][o].schools, 0);
  $("#office").innerHTML = `<option value="ALL">전국 (${total.toLocaleString()})</option>` + os.map((o) => `<option value="${o}">${esc(state.index.offices[o] || o)} (${state.index.years[state.year][o].schools})</option>`).join("");
  if (state.office !== "ALL" && !os.includes(state.office)) state.office = os.includes("B10") ? "B10" : os[0];
  $("#office").value = state.office;
  await changeOffice();
}

async function officeData(year, office) {
  const key = `${year}/${office}`;
  if (!cache[key]) cache[key] = fetch(`data/${key}.json`).then((r) => r.json());
  return cache[key];
}
// 전국: 시도 파일을 모두 받아 하나로 합친다(학교마다 교육청 코드를 붙인다)
async function allData(year) {
  const key = `${year}/ALL`;
  if (cache[key]) return cache[key];
  const os = Object.keys(state.index.years[year] || {}).sort();
  const parts = await Promise.all(os.map((o) => officeData(year, o)));
  const out = { schools: [], events: [] };
  parts.forEach((p, k) => {
    const base = out.schools.length;
    p.schools.forEach((s) => out.schools.push([...s.slice(0, 7), os[k]]));
    p.events.forEach((e) => out.events.push([e[0] + base, ...e.slice(1)]));
  });
  return (cache[key] = out);
}

async function changeOffice() {
  state.data = state.office === "ALL" ? await allData(state.year) : await officeData(state.year, state.office);
  const sg = state.office === "ALL" ? [] : [...new Set(state.data.schools.map((s) => s[5]).filter(Boolean))].sort();
  $("#sigungu").disabled = state.office === "ALL";
  $("#sigungu").innerHTML = `<option value="">전체</option>` + sg.map((x) => `<option>${esc(x)}</option>`).join("");
  if (!sg.includes(state.sigungu)) state.sigungu = "";
  $("#sigungu").value = state.sigungu;
  state.day = null;
  render();
}

function schools() {
  const q = state.q.trim();
  return state.data.schools
    .map((s, i) => ({ i, code: s[0], name: s[1], course: s[2], type: s[3], track: s[4], sigungu: s[5], found: s[6], office: s[7] || state.office }))
    .filter((s) => COURSE[state.course](s)
      && (!state.onlyMembers || isMember(s))
      && (!state.sigungu || s.sigungu === state.sigungu)
      && (!q || s.name.includes(q)));
}

function eventsOf(idxSet) {
  return state.data.events
    .filter((e) => idxSet.has(e[0]))
    .map((e) => ({ s: e[0], kind: e[1], term: e[2], start: e[3], end: e[4], grades: e[5], label: e[6], fixed: e[7] }));
}

function renderKinds() {
  const ks = Object.entries(state.index.kinds);
  $("#kinds").innerHTML = `<span class="t">일정</span>` + ks.map(([k, v]) => {
    const c = KC[k] || KC.midterm;
    return `<button data-k="${k}" class="${state.kinds.has(k) ? "on" : ""}" style="--k:rgb(${c.rgb});--p:${c.pastel};--ink:${c.ink}"><i></i>${esc(v.label)}</button>`;
  }).join("");
}

// 범례: 고른 일정 종류의 색과 진하기 설명
function renderLegend() {
  const items = [...state.kinds].filter((k) => KC[k]).map((k) =>
    `<span class="kl"><i style="background:linear-gradient(90deg,rgba(${KC[k].rgb},.16),rgba(${KC[k].rgb},.92))"></i>${esc(state.index.kinds[k].label)}</span>`).join("");
  document.querySelectorAll(".klegend").forEach((el) => { el.innerHTML = items; });
}

// 회원 학교(회원 학교 지도에 등록한 학교). 등록 서버가 연결되어 있을 때만 사용한다.
async function loadMembers() {
  if (!window.REGISTER_API) return;
  try {
    const d = await (await fetch(window.REGISTER_API)).json();
    if (!d.ok || !d.schools?.length) return;
    state.members = new Map(d.schools.map(([name, region, , , , n]) => {
      const sido = region.split(" ")[0];
      return [`${name}|${SIDO_ALIAS[sido] || sido}`, n];
    }));
    // 회원 학교 목록: 누르면 학급 수와 교육과정 편성을 보여 준다(school.js)
    const list = [...d.schools].sort((a, b) => b[5] - a[5] || a[0].localeCompare(b[0], "ko"));
    const strip = $("#memberStrip");
    strip.hidden = false;
    strip.innerHTML = `<div class="mst-head"><b>함께하는 커뮤니티 학교 ${list.length}곳</b><span>학교를 누르면 그 학교의 정보 교육과정과 학급 수를 볼 수 있습니다.</span></div>`
      + `<div class="mst-list">` + list.map(([name, region, kind, , , n], i) =>
        `<button type="button" data-i="${i}" class="${kind === "중" ? "m" : "h"}"><b>${esc(name.replace(/등학교$/, "").replace(/학교$/, ""))}</b><small>${esc(region.split(" ").slice(1).join(" "))}</small>${n > 1 ? `<em>${n}</em>` : ""}</button>`).join("") + `</div>`;
    strip.onclick = (e) => { const b = e.target.closest("button"); if (b) { const s = list[b.dataset.i]; window.SchoolCard.open({ name: s[0], region: s[1] }); } };
    state.memberRegion = new Map(d.schools.map(([name, region]) => { const s = region.split(" ")[0]; return [`${name}|${SIDO_ALIAS[s] || s}`, region]; }));
    if (state.data) render();
  } catch (e) { /* 회원 집계를 못 받아도 일정은 그대로 본다 */ }
}
function isMember(s) { return !!state.members?.has(`${s.name}|${OFFICE_SIDO[s.office]}`); }

function syncUrl() {
  const p = new URLSearchParams({ y: state.year, o: state.office });
  if (state.course !== "general") p.set("c", state.course);
  if (state.view !== "days") p.set("v", state.view);
  if (state.sigungu) p.set("s", state.sigungu);
  p.set("k", [...state.kinds].join(","));
  history.replaceState(null, "", "?" + p.toString());
}

function render() {
  syncUrl();
  const list = schools();
  const evs = eventsOf(new Set(list.map((s) => s.i))).filter((e) => state.kinds.has(e.kind));
  const withEv = new Set(evs.map((e) => e.s)).size;
  $("#summary").textContent = `학교 ${list.length}곳 · 일정이 있는 학교 ${withEv}곳`;
  if (state.view === "days") renderDays(list, evs);
  else if (state.view === "nation") renderNation();
  else renderTable(list);
}

function renderDays(list, evs) {
  const y = Number(state.year);
  const byDay = new Map();
  const mineIdx = new Set(list.filter((s) => state.mine.has(s.code)).map((s) => s.i));
  for (const e of evs) {
    for (let d = D(e.start); d <= D(e.end); d.setDate(d.getDate() + 1)) {
      const k = iso(d);
      if (!byDay.has(k)) byDay.set(k, new Map());
      byDay.get(k).set(e.s, e);
    }
  }
  const total = Math.max(1, list.length);
  let h = `<div></div>` + Array.from({ length: 31 }, (_, i) => `<div class="hd">${i + 1}</div>`).join("");
  for (let m = 0; m < 12; m++) {
    const yy = m < 10 ? y : y + 1;
    const mm = (m + 2) % 12;
    h += `<div class="m">${mm + 1}월</div>`;
    const days = new Date(yy, mm + 1, 0).getDate();
    for (let dd = 1; dd <= 31; dd++) {
      if (dd > days) { h += `<div class="c none"></div>`; continue; }
      const d = new Date(yy, mm, dd);
      const k = iso(d);
      const n = byDay.get(k)?.size || 0;
      const r = n / total;
      const mine = n && [...byDay.get(k).keys()].some((i) => mineIdx.has(i));
      let kind = null;
      if (n) { const cnt = {}; for (const e of byDay.get(k).values()) cnt[e.kind] = (cnt[e.kind] || 0) + 1; kind = topKind(cnt); }
      const cls = ["c", d.getDay() % 6 === 0 ? "we" : "", state.day === k ? "sel" : "", mine ? "mine" : ""].join(" ");
      h += `<div class="${cls}" data-d="${k}" style="${ramp(r, kind)}" title="${mm + 1}월 ${dd}일(${WD[d.getDay()]}) ${n ? esc(state.index.kinds[kind]?.label || "") + " " : ""}${n}곳 (${Math.round(r * 100)}%)"></div>`;
    }
  }
  const g = $("#grid");
  g.className = "grid";
  g.innerHTML = h;
  renderLegend();
  // 가장 많은 날(평일) 세 곳
  const top = [...byDay.entries()].filter(([k]) => D(k).getDay() % 6 !== 0)
    .map(([k, m]) => [k, m.size]).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 3);
  $("#peaks").innerHTML = top.length ? `<span class="t">가장 많은 날</span>` + top.map(([k, n]) =>
    `<span class="pk" data-d="${k}"><b>${md(k)}</b>${n.toLocaleString()}곳<span class="r">${Math.round((n / total) * 100)}%</span></span>`).join("") : "";
  renderDetail(list, byDay);
}

// 시도별 비교: 행은 시도, 열은 주(월요일 시작). 그 주 평일에 일정이 하루라도 있는 학교의 비율.
async function renderNation() {
  const y = Number(state.year);
  const box = $("#ngrid");
  box.innerHTML = `<p class="empty">전국 자료를 불러오는 중입니다.</p>`;
  const all = await allData(state.year);
  if (state.view !== "nation") return;
  const start = new Date(y, 2, 1); start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const end = new Date(y + 1, 2, 0);
  const weeks = [];
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 7)) weeks.push(new Date(d));
  const wk = (s) => Math.floor((D(s) - start) / 604800000);
  const sch = all.schools.map((s, i) => ({ i, name: s[1], course: s[2], track: s[4], office: s[7] }))
    .filter((s) => COURSE[state.course](s) && (!state.onlyMembers || isMember(s)));
  const ok = new Set(sch.map((s) => s.i));
  const offices = Object.keys(state.index.years[state.year] || {}).sort();
  const cnt = {}, seen = {};
  for (const s of sch) cnt[s.office] = (cnt[s.office] || 0) + 1;
  const kcnt = {};
  for (const e of all.events) {
    if (!ok.has(e[0]) || !state.kinds.has(e[1])) continue;
    const o = all.schools[e[0]][7];
    for (let d = D(e[3]); d <= D(e[4]); d.setDate(d.getDate() + 1)) {
      if (d.getDay() % 6 === 0) continue;
      const w = Math.floor((d - start) / 604800000);
      const k = `${o}:${w}`;
      (seen[k] ||= new Set()).add(e[0]);
      const kk = (kcnt[k] ||= {}); kk[e[1]] = (kk[e[1]] || 0) + 1;
    }
  }
  const cols = `86px repeat(${weeks.length},minmax(9px,1fr))`;
  // 월 표시는 그 주 금요일이 속한 달이 바뀌는 열에만 단다
  const fri = (w) => new Date(w.getFullYear(), w.getMonth(), w.getDate() + 4).getMonth();
  let h = `<div></div>` + weeks.map((w, i) => `<div class="mh">${i === 0 || fri(w) !== fri(weeks[i - 1]) ? `${fri(w) + 1}월` : ""}</div>`).join("");
  const kindAt = (o, i) => {
    if (o !== "ALL") return topKind(kcnt[`${o}:${i}`] || {});
    const sum = {}; for (const x of offices) for (const [k, v] of Object.entries(kcnt[`${x}:${i}`] || {})) sum[k] = (sum[k] || 0) + v;
    return topKind(sum);
  };
  const row = (label, o, n, get) => `<div class="o">${label}<small>${n}</small></div>` + weeks.map((w, i) => {
    if (!n) return `<div class="w na"></div>`;
    const v = get(i), r = v / n;
    return `<div class="w" data-o="${o}" data-w="${iso(w)}" style="${ramp(r, kindAt(o, i))}" title="${esc(label)} ${w.getMonth() + 1}월 ${w.getDate()}일 주 · ${v}곳 (${Math.round(r * 100)}%)"></div>`;
  }).join("");
  const tot = sch.length;
  h += `<div class="tot" style="display:contents">` + row("전국", "ALL", tot, (i) => offices.reduce((a, o) => a + (seen[`${o}:${i}`]?.size || 0), 0)) + `</div>`;
  for (const o of offices) h += row(esc(state.index.offices[o] || o), o, cnt[o] || 0, (i) => seen[`${o}:${i}`]?.size || 0);
  box.style.gridTemplateColumns = cols;
  box.innerHTML = h;
  renderLegend();
}

function renderDetail(list, byDay) {
  const box = $("#detail");
  if (!state.day || !byDay.has(state.day)) { box.hidden = true; return; }
  const d = D(state.day);
  const names = new Map(list.map((s) => [s.i, s]));
  const groups = {};
  for (const [i, e] of byDay.get(state.day)) {
    const key = (e.term ? `${e.term}학기 ` : "") + state.index.kinds[e.kind].label;
    (groups[key] ||= []).push({ s: names.get(i), e });
  }
  box.hidden = false;
  box.innerHTML = `<h3>${d.getMonth() + 1}월 ${d.getDate()}일(${WD[d.getDay()]})</h3>` + Object.entries(groups).map(([k, arr]) =>
    `<p><b>${esc(k)}</b> ${arr.length}곳</p><ul>` + arr.sort((a, b) => a.s.name.localeCompare(b.s.name, "ko")).map(({ s, e }) =>
      `<li>${state.mine.has(s.code) ? "★ " : ""}${esc(s.name)} <span class="g">${esc(s.sigungu)} · ${md(e.start)}~${md(e.end)} ${esc(gradesText(e.grades, s.course))}${e.fixed ? ' <span class="fix">✎</span>' : ""}</span></li>`).join("") + `</ul>`).join("");
}

function renderTable(list) {
  const cols = COLS.filter((c) => state.kinds.has(c.kind));
  const evs = eventsOf(new Set(list.map((s) => s.i)));
  const cell = new Map();
  for (const e of evs) {
    const c = cols.findIndex((c) => c.kind === e.kind && (c.term === 0 || c.term === e.term));
    if (c < 0) continue;
    const k = `${e.s}:${c}`;
    (cell.get(k) || cell.set(k, []).get(k)).push(e);
  }
  const first = (s, c) => (cell.get(`${s.i}:${c}`) || []).map((e) => e.start).sort()[0] || "9999";
  const rows = [...list].sort((a, b) => {
    const ma = state.mine.has(a.code), mb = state.mine.has(b.code);
    if (ma !== mb) return ma ? -1 : 1;
    if (state.sort !== null) { const x = first(a, state.sort), y = first(b, state.sort); if (x !== y) return x < y ? -1 : 1; }
    return a.name.localeCompare(b.name, "ko");
  });
  if (!rows.length) { $("#table").innerHTML = `<tr><td class="empty">조건에 맞는 학교가 없습니다.</td></tr>`; return; }
  let h = `<thead><tr><th>학교</th><th>시군구</th>` + cols.map((c, i) => `<th data-sort="${i}" class="${state.sort === i ? "sorted" : ""}">${esc(c.label)}</th>`).join("") + `</tr></thead><tbody>`;
  for (const s of rows) {
    const mine = state.mine.has(s.code);
    const mem = isMember(s);
    h += `<tr class="${mine ? "mine" : ""}"><td class="name"><button class="star ${mine ? "on" : ""}" data-code="${s.code}" title="우리 학교로 저장">${mine ? "★" : "☆"}</button>${mem ? `<a class="memlink" data-open="${s.code}" data-name="${esc(s.name)}">${esc(s.name)}</a> <span class="mem">커뮤니티</span>` : esc(s.name)} <span class="g">${esc(s.type)}</span></td><td>${esc(s.sigungu)}</td>`;
    cols.forEach((c, i) => {
      const es = (cell.get(`${s.i}:${i}`) || []).sort((a, b) => (a.start < b.start ? -1 : 1));
      h += `<td>` + (es.map((e) => `${md(e.start)}~${md(e.end)}${e.grades && gradesText(e.grades, s.course) ? ` <span class="g">${gradesText(e.grades, s.course)}</span>` : ""}${e.fixed ? ' <span class="fix" title="교사가 정정한 일정">✎</span>' : ""}`).join("<br>") || `<span class="g">-</span>`) + `</td>`;
    });
    h += `</tr>`;
  }
  $("#table").innerHTML = h + `</tbody>`;
}

// 이벤트
$("#year").onchange = (e) => { state.year = e.target.value; changeYear(); window.MySchool.render($("#myschool"), { year: state.year }); };
$("#office").onchange = (e) => { state.office = e.target.value; state.sigungu = ""; changeOffice(); };
$("#sigungu").onchange = (e) => { state.sigungu = e.target.value; state.day = null; render(); };
$("#course").onchange = (e) => { state.course = e.target.value; state.day = null; render(); };
$("#peaks").onclick = (e) => { const p = e.target.closest(".pk"); if (p) { state.day = p.dataset.d; render(); } };
$("#ngrid").onclick = async (e) => {
  const c = e.target.closest(".w"); if (!c || !c.dataset.o) return;
  state.office = c.dataset.o; state.sigungu = ""; state.day = c.dataset.w; $("#office").value = state.office;
  setView("days"); await changeOffice(); state.day = c.dataset.w; render();
};
$("#q").oninput = (e) => { state.q = e.target.value; render(); };
$("#kinds").onclick = (e) => {
  const k = e.target.dataset.k; if (!k) return;
  if (state.kinds.has(k) && state.kinds.size > 1) state.kinds.delete(k); else state.kinds.add(k);
  renderKinds(); render();
};
function setView(v) {
  state.view = v;
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.view === v));
  $("#days").hidden = v !== "days"; $("#nation").hidden = v !== "nation"; $("#schools").hidden = v !== "schools";
}
document.querySelector(".tabs").onclick = (e) => {
  const v = e.target.dataset.view; if (!v) return;
  setView(v); render();
};
$("#grid").onclick = (e) => {
  const d = e.target.dataset.d; if (!d) return;
  state.day = state.day === d ? null : d; render();
};
$("#table").onclick = (e) => {
  if (e.target.dataset.open) {
    const name = e.target.dataset.name;
    return window.SchoolCard.open({ code: e.target.dataset.open, name, region: state.memberRegion?.get(`${name}|${OFFICE_SIDO[state.office] || ""}`) || "" });
  }
  const code = e.target.dataset.code;
  if (code) {
    state.mine.has(code) ? state.mine.delete(code) : state.mine.add(code);
    localStorage.setItem("myschools", JSON.stringify([...state.mine]));
    render(); return;
  }
  const s = e.target.dataset.sort;
  if (s !== undefined) { state.sort = state.sort === Number(s) ? null : Number(s); render(); }
};

load().catch((err) => { $("#grid").innerHTML = `<p class="empty">데이터를 불러오지 못했습니다. ${esc(err.message)}</p>`; });
