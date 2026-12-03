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
  index: null, data: null, year: null, office: null, sigungu: "", general: true, q: "",
  kinds: new Set(["midterm", "final"]), view: "days", sort: null, day: null,
  mine: new Set(JSON.parse(localStorage.getItem("myschools") || "[]")),
};
const cache = {};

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
  $("#generated").textContent = `정리한 날 ${state.index.generated} · 데이터 구조 버전 ${state.index.schema_version}`;
  renderKinds();
  await changeYear();
}

function offices() {
  return Object.keys(state.index.years[state.year] || {}).sort();
}

async function changeYear() {
  const os = offices();
  $("#office").innerHTML = os.map((o) => `<option value="${o}">${esc(state.index.offices[o] || o)} (${state.index.years[state.year][o].schools})</option>`).join("");
  if (!os.includes(state.office)) state.office = os.includes("B10") ? "B10" : os[0];
  $("#office").value = state.office;
  await changeOffice();
}

async function changeOffice() {
  const key = `${state.year}/${state.office}`;
  if (!cache[key]) cache[key] = await (await fetch(`data/${key}.json`)).json();
  state.data = cache[key];
  const sg = [...new Set(state.data.schools.map((s) => s[5]).filter(Boolean))].sort();
  $("#sigungu").innerHTML = `<option value="">전체</option>` + sg.map((x) => `<option>${esc(x)}</option>`).join("");
  if (!sg.includes(state.sigungu)) state.sigungu = "";
  $("#sigungu").value = state.sigungu;
  state.day = null;
  render();
}

function schools() {
  const q = state.q.trim();
  return state.data.schools
    .map((s, i) => ({ i, code: s[0], name: s[1], course: s[2], type: s[3], track: s[4], sigungu: s[5], found: s[6] }))
    .filter((s) => (!state.general || s.track === "일반계" || s.course !== "고등학교")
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
  $("#kinds").innerHTML = ks.map(([k, v]) => `<button data-k="${k}" class="${state.kinds.has(k) ? "on" : ""}">${esc(v.label)}</button>`).join("");
}

function syncUrl() {
  const p = new URLSearchParams({ y: state.year, o: state.office });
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
  if (state.view === "days") renderDays(list, evs); else renderTable(list);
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
  const onlyBreak = [...state.kinds].every((k) => state.index.kinds[k]?.group === "break");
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
      const l = n === 0 ? 0 : r > 0.75 ? 4 : r > 0.5 ? 3 : r > 0.25 ? 2 : 1;
      const mine = n && [...byDay.get(k).keys()].some((i) => mineIdx.has(i));
      const cls = ["c", d.getDay() % 6 === 0 ? "we" : "", state.day === k ? "sel" : "", mine ? "mine" : ""].join(" ");
      h += `<div class="${cls}" data-d="${k}" data-l="${l}" title="${mm + 1}월 ${dd}일(${WD[d.getDay()]}) ${n}곳">${n || ""}</div>`;
    }
  }
  const g = $("#grid");
  g.className = "grid" + (onlyBreak ? " brk" : "");
  g.innerHTML = h;
  renderDetail(list, byDay);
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
    h += `<tr class="${mine ? "mine" : ""}"><td class="name"><button class="star ${mine ? "on" : ""}" data-code="${s.code}" title="우리 학교로 저장">${mine ? "★" : "☆"}</button>${esc(s.name)} <span class="g">${esc(s.type)}</span></td><td>${esc(s.sigungu)}</td>`;
    cols.forEach((c, i) => {
      const es = (cell.get(`${s.i}:${i}`) || []).sort((a, b) => (a.start < b.start ? -1 : 1));
      h += `<td>` + (es.map((e) => `${md(e.start)}~${md(e.end)}${e.grades && gradesText(e.grades, s.course) ? ` <span class="g">${gradesText(e.grades, s.course)}</span>` : ""}${e.fixed ? ' <span class="fix" title="교사가 정정한 일정">✎</span>' : ""}`).join("<br>") || `<span class="g">-</span>`) + `</td>`;
    });
    h += `</tr>`;
  }
  $("#table").innerHTML = h + `</tbody>`;
}

// 이벤트
$("#year").onchange = (e) => { state.year = e.target.value; changeYear(); };
$("#office").onchange = (e) => { state.office = e.target.value; state.sigungu = ""; changeOffice(); };
$("#sigungu").onchange = (e) => { state.sigungu = e.target.value; state.day = null; render(); };
$("#general").onchange = (e) => { state.general = e.target.checked; render(); };
$("#q").oninput = (e) => { state.q = e.target.value; render(); };
$("#kinds").onclick = (e) => {
  const k = e.target.dataset.k; if (!k) return;
  if (state.kinds.has(k) && state.kinds.size > 1) state.kinds.delete(k); else state.kinds.add(k);
  renderKinds(); render();
};
document.querySelector(".tabs").onclick = (e) => {
  const v = e.target.dataset.view; if (!v) return;
  state.view = v;
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.view === v));
  $("#days").hidden = v !== "days"; $("#schools").hidden = v !== "schools";
  render();
};
$("#grid").onclick = (e) => {
  const d = e.target.dataset.d; if (!d) return;
  state.day = state.day === d ? null : d; render();
};
$("#table").onclick = (e) => {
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
