// 회원 학교 지도. 학교 위치: geo/schools.json, 시군구 경계: geo/sigungu.json, 등록 집계: REGISTER_API(GET)
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const API = window.REGISTER_API || "";
const DEMO = !API || new URLSearchParams(location.search).has("demo");
const YEAR = Number(new Intl.DateTimeFormat("en", { timeZone: "Asia/Seoul", year: "numeric" }).format(new Date()));

// 시도: 학교 주소의 첫 낱말 ↔ 시군구 경계 코드 앞 두 자리
const SIDO = [
  ["서울특별시", "서울", ["11"]], ["부산광역시", "부산", ["21"]], ["대구광역시", "대구", ["22"]], ["인천광역시", "인천", ["23"]],
  ["전남광주통합특별시", "전남광주", ["24", "36"]], ["대전광역시", "대전", ["25"]], ["울산광역시", "울산", ["26"]],
  ["세종특별자치시", "세종", ["29"]], ["경기도", "경기", ["31"]], ["강원특별자치도", "강원", ["32"]], ["충청북도", "충북", ["33"]],
  ["충청남도", "충남", ["34"]], ["전북특별자치도", "전북", ["35"]], ["경상북도", "경북", ["37"]], ["경상남도", "경남", ["38"]],
  ["제주특별자치도", "제주", ["39"]],
];
const ALIAS = { "광주광역시": "전남광주통합특별시", "전라남도": "전남광주통합특별시", "강원도": "강원특별자치도", "전라북도": "전북특별자치도" };
const sidoOf = (region) => { const s = String(region).split(" ")[0]; return ALIAS[s] || s; };
const short = (full) => (SIDO.find((x) => x[0] === full) || [, full])[1];

const st = { color: "n", dist: [], nat: null, view: null, sel: "", schools: [], data: null, mine: JSON.parse(localStorage.getItem("member") || "null"), pick: null };
const cv = $("#map"), ctx = cv.getContext("2d"), box = $("#mapbox"), pinsEl = $("#pins");

// ---------- 지도 ----------
function fit(g) {
  const w = box.clientWidth, h = box.clientHeight;
  const kx = Math.cos(((g.a0 + g.a1) / 2) * Math.PI / 180);
  const sc = Math.min(w / ((g.o1 - g.o0) * kx), h / (g.a1 - g.a0)) * 0.9;
  const cx = ((g.o0 + g.o1) / 2) * kx, cy = (g.a0 + g.a1) / 2;
  return { g, sc, P: (la, lo) => [w / 2 + (lo * kx - cx) * sc, h / 2 - (la - cy) * sc] };
}
function bboxOf(list) {
  const g = { a0: 90, a1: -90, o0: 180, o1: -180 };
  for (const d of list) { g.o0 = Math.min(g.o0, d.b[0]); g.a0 = Math.min(g.a0, d.b[1]); g.o1 = Math.max(g.o1, d.b[2]); g.a1 = Math.max(g.a1, d.b[3]); }
  return g;
}
function codesOf(full) { return (SIDO.find((x) => x[0] === full) || [, , []])[2]; }
function inSel(d) { return !st.sel || codesOf(st.sel).includes(d.c.slice(0, 2)); }

function draw() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5), w = box.clientWidth, h = box.clientHeight;
  cv.width = w * dpr; cv.height = h * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  ctx.lineJoin = "round";
  const P = st.view.P, max = Math.max(1, ...st.dist.map((d) => d.n));
  for (const d of st.dist) {
    const on = inSel(d);
    if (!d.path || d.path.sc !== st.view.sc || d.path.g !== st.view.g) {
      const path = new Path2D();
      for (const poly of d.p) for (const ring of poly) {
        ring.forEach(([lo, la], i) => { const [x, y] = P(la, lo); i ? path.lineTo(x, y) : path.moveTo(x, y); });
        path.closePath();
      }
      path.sc = st.view.sc; path.g = st.view.g; d.path = path;
    }
    let fill;
    if (!on) fill = "rgba(225,230,240,.55)";
    else if (st.color === "n") fill = d.n ? `rgba(47,111,222,${(0.18 + 0.6 * Math.sqrt(d.n / max)).toFixed(3)})` : "#fff";
    else { const v = sidoVal(sidoOfDist(d)); fill = v == null ? "#f3f4f7" : `rgba(${COLOR[st.color].rgb},${(0.12 + 0.75 * v).toFixed(3)})`; }
    ctx.fillStyle = fill;
    ctx.fill(d.path, "evenodd");
    ctx.lineWidth = on ? 0.8 : 0.5; ctx.strokeStyle = on ? "rgba(70,90,130,.45)" : "rgba(150,160,180,.35)";
    ctx.stroke(d.path);
  }
}

// 지도 색: 시도 단위 값(3명 미만 시도는 비움)을 0~1로 맞춘다
const COLOR = {
  new: { rgb: "224,123,57", label: "신규 비율", fmt: (r) => `${Math.round((r.newN / r.n) * 100)}%`, v: (r) => r.newN / r.n },
  career: { rgb: "124,77,201", label: "평균 교직 연차", fmt: (r) => `${r.career}년차`, v: (r) => r.career },
  tenure: { rgb: "31,157,107", label: "이 학교 평균 근무", fmt: (r) => `${r.tenure}년째`, v: (r) => r.tenure },
};
function sidoRows() { return (st.data?.sido || []).filter((r) => r.career != null); }
function sidoVal(full) {
  const rows = sidoRows(), r = rows.find((x) => x.sido === full);
  if (!r) return null;
  const vs = rows.map(COLOR[st.color].v), lo = Math.min(...vs), hi = Math.max(...vs);
  return hi > lo ? (COLOR[st.color].v(r) - lo) / (hi - lo) : 0.5;
}
function scaleLegend() {
  const el = $("#scale");
  if (st.color === "n") { el.innerHTML = `<span>적음</span><i style="background:linear-gradient(90deg,rgba(47,111,222,.18),rgba(47,111,222,.78))"></i><span>많음</span>`; return; }
  const c = COLOR[st.color], rows = sidoRows();
  if (!rows.length) { el.innerHTML = `<span class="muted">지역마다 3명 이상 모이면 색으로 표시합니다.</span>`; return; }
  const vs = rows.map(c.v), lo = rows[vs.indexOf(Math.min(...vs))], hi = rows[vs.indexOf(Math.max(...vs))];
  el.innerHTML = `<span>${c.fmt(lo)}</span><i style="background:linear-gradient(90deg,rgba(${c.rgb},.12),rgba(${c.rgb},.87))"></i><span>${c.fmt(hi)}</span>`;
}

function pinSize(n) { return Math.round(9 + 6 * Math.sqrt(n)); }
// 전국 보기에서 시도 원을 놓을 자리(서로 겹치지 않게 정한 대표 위치)
const SIDO_AT = {
  "서울특별시": [37.56, 126.98], "인천특별시": [37.45, 126.42], "인천광역시": [37.45, 126.42], "경기도": [37.2, 127.38],
  "강원특별자치도": [37.75, 128.3], "충청북도": [36.8, 127.8], "충청남도": [36.5, 126.78], "세종특별자치시": [36.66, 127.2],
  "대전광역시": [36.3, 127.42], "전북특별자치도": [35.72, 127.15], "전남광주통합특별시": [34.85, 126.95],
  "경상북도": [36.35, 128.75], "대구광역시": [35.87, 128.6], "울산광역시": [35.56, 129.33], "경상남도": [35.3, 128.25],
  "부산광역시": [35.12, 129.05], "제주특별자치도": [33.38, 126.55],
};
function placePins() {
  const P = st.view.P;
  const mineKey = st.mine && `${st.mine.school}|${st.mine.region}`;
  if (!st.sel) {
    // 전국: 시도마다 원 하나, 안에 합계 하나
    const sum = {};
    for (const s of st.schools) { const k = sidoOf(s.region); (sum[k] ||= { n: 0, schools: 0 }); sum[k].n += s.n; sum[k].schools++; }
    const max = Math.max(1, ...Object.values(sum).map((v) => v.n));
    const mineSido = st.mine && sidoOf(st.mine.region);
    pinsEl.innerHTML = Object.entries(sum).filter(([k]) => SIDO_AT[k]).map(([k, v]) => {
      const [x, y] = P(...SIDO_AT[k]), z = Math.round(26 + 30 * Math.sqrt(v.n / max));
      return `<div class="pin sido${k === mineSido ? " me" : ""}" data-sido="${esc(k)}" data-tip="${esc(short(k))} · 선생님 ${v.n}명, 학교 ${v.schools}곳" style="transform:translate(${x}px,${y}px)">`
        + `<div class="d" style="width:${z}px;height:${z}px">${v.n}</div><span class="sn" style="top:${z / 2 + 3}px">${esc(short(k))}</span></div>`;
    }).join("");
    return;
  }
  // 시도: 학교 점. 인원은 점 크기로, 숫자는 3명 이상만
  const list = st.schools.filter((s) => sidoOf(s.region) === st.sel);
  const pts = list.map((s) => P(s.lat, s.lng));
  const TH = 14, groups = [];
  pts.forEach((p, i) => {
    let g = groups.find((g) => (g.x - p[0]) ** 2 + (g.y - p[1]) ** 2 < TH * TH);
    if (!g) groups.push(g = { x: p[0], y: p[1], m: [] });
    g.m.push(i);
  });
  const off = pts.map(() => [0, 0]);
  for (const g of groups) if (g.m.length > 1) {
    const r = 9 + g.m.length * 2.2;
    g.m.forEach((i, k) => { const a = (2 * Math.PI * k) / g.m.length - Math.PI / 2; off[i] = [Math.cos(a) * r, Math.sin(a) * r]; });
  }
  pinsEl.innerHTML = list.map((s, i) => {
    const z = pinSize(s.n), x = pts[i][0] + off[i][0], y = pts[i][1] + off[i][1];
    return `<div class="pin ${s.kind === "중" ? "m" : "h"}${s.key === mineKey ? " me" : ""}" data-tip="${esc(s.name)} · ${esc(s.region.split(" ").slice(1).join(" "))} · ${s.n}명" style="transform:translate(${x}px,${y}px)">`
      + `<div class="d" style="width:${z}px;height:${z}px">${s.n >= 3 ? s.n : ""}</div></div>`;
  }).join("");
}
function render() { draw(); placePins(); scaleLegend(); }
function setView() {
  st.view = fit(st.sel ? bboxOf(st.dist.filter(inSel)) : st.nat);
  render();
}

function districtAt(x, y) {
  for (const d of st.dist) if (d.path && ctx.isPointInPath(d.path, x * (cv.width / box.clientWidth), y * (cv.height / box.clientHeight), "evenodd")) return d;
  return null;
}
function sidoOfDist(d) { return (SIDO.find((s) => s[2].includes(d.c.slice(0, 2))) || [""])[0]; }

cv.addEventListener("click", (e) => {
  const r = cv.getBoundingClientRect(), d = districtAt(e.clientX - r.left, e.clientY - r.top);
  if (!d) return;
  const s = sidoOfDist(d);
  st.sel = st.sel === s ? "" : s; $("#sido").value = st.sel; setView(); kpis();
});
cv.addEventListener("mousemove", (e) => {
  const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const d = districtAt(x, y);
  const tip = $("#tip");
  if (d) {
    tip.hidden = false; tip.style.left = x + "px"; tip.style.top = y + "px";
    const r = sidoRows().find((x) => x.sido === sidoOfDist(d));
    tip.textContent = `${short(sidoOfDist(d))} ${d.name}` + (d.n ? ` · ${d.n}명` : "")
      + (st.color !== "n" ? (r ? ` · ${short(r.sido)} ${COLOR[st.color].label} ${COLOR[st.color].fmt(r)}` : " · 시도 값 없음") : "");
  } else tip.hidden = true;
});
cv.addEventListener("mouseleave", () => ($("#tip").hidden = true));
// 점 말풍선: 마우스를 올리거나(데스크톱) 누르면(휴대폰) 보인다
function pinTip(p) {
  const tip = $("#tip"), r = box.getBoundingClientRect(), q = p.querySelector(".d").getBoundingClientRect();
  tip.hidden = false; tip.textContent = p.dataset.tip;
  tip.style.left = q.left + q.width / 2 - r.left + "px"; tip.style.top = q.top - r.top + 2 + "px";
}
pinsEl.addEventListener("mouseover", (e) => { const p = e.target.closest(".pin"); if (p) pinTip(p); });
pinsEl.addEventListener("mouseout", (e) => { if (e.target.closest(".pin")) $("#tip").hidden = true; });
pinsEl.addEventListener("click", (e) => {
  const p = e.target.closest(".pin"); if (!p) return;
  if (p.dataset.sido) { st.sel = p.dataset.sido; $("#sido").value = st.sel; setView(); kpis(); $("#tip").hidden = true; }
  else pinTip(p);
});
$("#color").addEventListener("change", (e) => { st.color = e.target.value; render(); });
$("#sido").addEventListener("change", (e) => { st.sel = e.target.value; setView(); kpis(); });
window.addEventListener("resize", () => st.view && setView());

// ---------- 점-다각형 ----------
function inRing(lo, la, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > la) !== (yj > la) && lo < ((xj - xi) * (la - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function distOf(la, lo) {
  for (const d of st.dist) {
    const b = d.b; if (lo < b[0] || lo > b[2] || la < b[1] || la > b[3]) continue;
    for (const poly of d.p) { let c = false; for (const ring of poly) if (inRing(lo, la, ring)) c = !c; if (c) return d; }
  }
  return null;
}

// ---------- 집계 ----------
function apply(data) {
  st.data = data;
  st.schools = (data.schools || []).map(([name, region, kind, lat, lng, n]) => ({ key: `${name}|${region}`, name, region, kind, lat, lng, n }))
    .sort((a, b) => a.n - b.n);
  st.dist.forEach((d) => (d.n = 0));
  for (const s of st.schools) { const d = distOf(s.lat, s.lng); if (d) d.n += s.n; }
  setView(); kpis(); stats();
}
function kpis() {
  const d = st.data; if (!d) return;
  const list = st.schools.filter((s) => !st.sel || sidoOf(s.region) === st.sel);
  $("#kT").textContent = list.reduce((a, s) => a + s.n, 0).toLocaleString();
  $("#kS").textContent = list.length.toLocaleString();
  if (st.sel) {
    const r = (d.sido || []).find((x) => x.sido === st.sel);
    $("#kN").textContent = r && r.newN != null ? `${r.newN}명` : "-";
  } else $("#kN").textContent = d.newTotal != null ? `${d.newTotal}명` : "-";
}
function stats() {
  const d = st.data, min = d.rules?.minCell ?? 3;
  $("#ny").textContent = d.rules?.newYears ?? 3;
  const rows = [...(d.sido || [])].sort((a, b) => b.n - a.n);
  const maxN = Math.max(1, ...rows.map((r) => r.n));
  $("#sidoTable").innerHTML = `<thead><tr><th>지역</th><th class="num">선생님</th><th>신규 비율</th><th class="num">평균 교직 연차</th><th class="num">이 학교 평균 근무</th></tr></thead><tbody>`
    + rows.map((r) => {
      const hidden = r.career == null;
      const pct = hidden ? 0 : Math.round((r.newN / r.n) * 100);
      return `<tr><td>${esc(short(r.sido))}</td>`
        + `<td class="num"><span class="hbar" style="width:${Math.round((r.n / maxN) * 60)}px"></span>${r.n}</td>`
        + (hidden ? `<td colspan="3" class="muted">${min}명 미만이라 표시하지 않습니다.</td>`
          : `<td class="barcell"><span class="hbar new" style="width:${pct}px"></span>${r.newN}명 (${pct}%)</td><td class="num">${r.career}년차</td><td class="num">${r.tenure}년째</td>`)
        + `</tr>`;
    }).join("") + `</tbody>` + (rows.length ? "" : `<tbody><tr><td colspan="5" class="muted">아직 등록한 선생님이 없습니다.</td></tr></tbody>`);
  bars("#dCareer", ["1~3년차", "4~10년차", "11~20년차", "21~30년차", "31년차 이상"], d.career);
  bars("#dTenure", ["1년째", "2년째", "3년째", "4년째", "5년째 이상"], d.tenure);
}
function bars(sel, labels, vals) {
  if (!vals) { $(sel).innerHTML = `<p class="muted">등록이 더 모이면 표시합니다.</p>`; return; }
  const m = Math.max(1, ...vals);
  $(sel).innerHTML = labels.map((l, i) => `<div class="b"><span>${l}</span><span class="t"><span class="f" style="width:${(vals[i] / m) * 100}%"></span></span><span class="c">${vals[i]}</span></div>`).join("");
}

// 예시 데이터: 서버의 집계 방식과 같게 만든다
function demoData(extra) {
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const pool = GEO.filter((s) => s[4] === "고" || rnd() < 0.25);
  const people = [];
  for (let i = 0; i < 260; i++) {
    const s = pool[Math.floor(rnd() * pool.length)];
    const hire = YEAR - Math.floor(rnd() ** 1.6 * 32);
    people.push({ s, hire, move: Math.max(hire, YEAR - Math.floor(rnd() * 5)) });
    if (rnd() < 0.25) people.push({ s, hire: YEAR - Math.floor(rnd() * 20), move: YEAR - Math.floor(rnd() * 4) });
  }
  if (extra) people.push({ s: [extra.school, extra.region, 0, 0, extra.kind], hire: extra.hire, move: extra.move, lat: extra.lat, lng: extra.lng });
  return aggregate(people.map((p) => ({ school: p.s[0], region: p.s[1], kind: p.s[4], lat: p.lat ?? p.s[2], lng: p.lng ?? p.s[3], hire: p.hire, move: Math.max(p.hire, p.move) })));
}
function aggregate(list) {
  const schools = {}, sido = {}, career = [0, 0, 0, 0, 0], tenure = [0, 0, 0, 0, 0];
  let newTotal = 0;
  for (const r of list) {
    const k = `${r.school}|${r.region}`;
    (schools[k] ||= [r.school, r.region, r.kind, r.lat, r.lng, 0])[5]++;
    const c = YEAR - r.hire + 1, t = YEAR - r.move + 1, s = (sido[sidoOf(r.region)] ||= { n: 0, newN: 0, c: 0, t: 0 });
    s.n++; s.c += c; s.t += t; if (c <= 3) { s.newN++; newTotal++; }
    career[c <= 3 ? 0 : c <= 10 ? 1 : c <= 20 ? 2 : c <= 30 ? 3 : 4]++;
    tenure[Math.min(t, 5) - 1]++;
  }
  return {
    ok: true, total: list.length, newTotal, schools: Object.values(schools), career, tenure, rules: { minCell: 3, newYears: 3 },
    sido: Object.entries(sido).map(([k, s]) => s.n >= 3 ? { sido: k, n: s.n, newN: s.newN, career: Math.round((s.c / s.n) * 10) / 10, tenure: Math.round((s.t / s.n) * 10) / 10 } : { sido: k, n: s.n }),
  };
}

async function refresh() {
  if (DEMO) return apply(demoData(st.mine));
  try {
    const d = await (await fetch(API)).json();
    if (!d.ok) throw new Error(d.error);
    $("#codeWrap").hidden = !d.needCode;
    apply(d);
  } catch (e) {
    $("#msg").className = "msg err"; $("#msg").textContent = "등록 현황을 불러오지 못했습니다. 잠시 뒤 새로고침해 주세요.";
  }
}

// ---------- 등록 ----------
let GEO = [];
function years(sel, from) {
  $(sel).innerHTML = `<option value="">선택</option>` + Array.from({ length: YEAR - from + 1 }, (_, i) => YEAR - i).map((y) => `<option>${y}</option>`).join("");
}
function calc() {
  const h = +$("#hire").value, m = +$("#move").value;
  if (h && m && m < h) { $("#calc").innerHTML = `전입연도는 임용연도보다 빠를 수 없습니다.`; return false; }
  $("#calc").innerHTML = h && m ? `교직 <b>${YEAR - h + 1}년차</b>, 이 학교 <b>${YEAR - m + 1}년째</b>${YEAR - h + 1 <= 3 ? " · 신규 선생님" : ""}` : "";
  return !!(h && m && st.pick);
}
function search(q) {
  q = q.trim().replace(/\s/g, "");
  if (q.length < 2) return [];
  const a = [], b = [];
  for (const s of GEO) { const i = s[0].indexOf(q); if (i === 0) a.push(s); else if (i > 0) b.push(s); if (a.length >= 12) break; }
  return a.concat(b).slice(0, 12);
}
$("#q").addEventListener("input", (e) => {
  const r = search(e.target.value);
  $("#list").innerHTML = r.map((s, i) => `<button type="button" data-i="${i}">${esc(s[0])}<small>${esc(s[1])}</small></button>`).join("")
    || (e.target.value.trim().length >= 2 ? `<p class="muted">찾는 학교가 없습니다. 중학교와 고등학교만 등록할 수 있습니다.</p>` : "");
  $("#list").onclick = (ev) => { const btn = ev.target.closest("button"); if (btn) choose(r[btn.dataset.i]); };
});
function choose(s) {
  st.pick = s;
  $("#list").innerHTML = ""; $("#q").value = ""; $("#q").parentElement.hidden = true;
  $("#chosen").hidden = false;
  $("#chosen").innerHTML = `<span><b>${esc(s[0])}</b><small>${esc(s[1])}</small></span><a id="rechoose">다시 찾기</a>`;
  $("#rechoose").onclick = () => { st.pick = null; $("#chosen").hidden = true; $("#q").parentElement.hidden = false; $("#q").focus(); calc(); };
  calc();
}
$("#hire").addEventListener("change", calc);
$("#move").addEventListener("change", calc);

function token() {
  const a = new Uint8Array(18); crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function post(body) {
  if (DEMO) return { ok: true, demo: true };
  const r = await fetch(API, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) });
  return r.json();
}
$("#form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("#msg");
  if (!calc()) { msg.className = "msg err"; msg.textContent = "학교, 임용연도, 전입연도를 모두 골라 주세요."; return; }
  const s = st.pick;
  const rec = { token: st.mine?.token || token(), school: s[0], region: s[1], kind: s[4], lat: s[2], lng: s[3], hire: +$("#hire").value, move: +$("#move").value };
  $("#submit").disabled = true; msg.className = "msg"; msg.textContent = "저장하는 중입니다.";
  try {
    const r = await post({ action: "save", code: $("#code").value, ...rec });
    if (!r.ok) throw new Error(r.error || "저장하지 못했습니다.");
    st.mine = rec; localStorage.setItem("member", JSON.stringify(rec));
    msg.className = "msg ok"; msg.textContent = r.demo ? "예시 화면이라 서버에는 저장되지 않았습니다. 지도에는 표시해 두었습니다." : "등록했습니다. 감사합니다.";
    resetForm(); showMine(); await refresh();
    st.sel = sidoOf(rec.region); $("#sido").value = st.sel; setView(); kpis();
  } catch (err) {
    msg.className = "msg err"; msg.textContent = err.message;
  } finally { $("#submit").disabled = false; }
});
function resetForm() {
  st.pick = null; $("#chosen").hidden = true; $("#q").parentElement.hidden = false; $("#hire").value = ""; $("#move").value = ""; calc();
  $("#form").hidden = !!st.mine; $("#regTitle").textContent = st.mine ? "내 등록" : "우리 학교 등록하기";
}
function showMine() {
  const m = st.mine, box2 = $("#mine");
  box2.hidden = !m; $("#form").hidden = !!m;
  $("#regTitle").textContent = m ? "내 등록" : "우리 학교 등록하기";
  if (!m) return;
  box2.innerHTML = `<b>${esc(m.school)}</b> <span class="muted">${esc(m.region)}</span><br>교직 ${YEAR - m.hire + 1}년차, 이 학교 ${YEAR - m.move + 1}년째`
    + `<div class="row"><button id="edit">고치기</button><button id="del">지우기</button></div>`;
  $("#edit").onclick = () => {
    $("#form").hidden = false;
    choose([m.school, m.region, m.lat, m.lng, m.kind]);
    $("#hire").value = m.hire; $("#move").value = m.move; calc();
  };
  $("#del").onclick = async () => {
    if (!confirm("등록을 지울까요? 지도와 통계에서 제외됩니다.")) return;
    const r = await post({ action: "delete", token: m.token, code: $("#code").value }).catch(() => ({ ok: false }));
    if (!r.ok) { $("#msg").className = "msg err"; $("#msg").textContent = r.error || "지우지 못했습니다."; return; }
    st.mine = null; localStorage.removeItem("member");
    $("#msg").className = "msg ok"; $("#msg").textContent = "등록을 지웠습니다.";
    showMine(); refresh();
  };
}

// ---------- 시작 ----------
(async function init() {
  $("#demo").hidden = !DEMO;
  years("#hire", 1975); years("#move", 1975);
  $("#sido").innerHTML = `<option value="">전국</option>` + SIDO.map((s) => `<option value="${s[0]}">${s[1]}</option>`).join("");
  const [sg, geo] = await Promise.all([fetch("geo/sigungu.json").then((r) => r.json()), fetch("geo/schools.json").then((r) => r.json())]);
  GEO = geo.schools; $("#ref").textContent = geo.reference_date || "";
  st.dist = sg.sigungu.map((f) => {
    const b = [180, 90, -180, -90];
    for (const poly of f.p) for (const ring of poly) for (const [lo, la] of ring) {
      b[0] = Math.min(b[0], lo); b[1] = Math.min(b[1], la); b[2] = Math.max(b[2], lo); b[3] = Math.max(b[3], la);
    }
    return { name: f.n, c: f.c, p: f.p, b, n: 0 };
  });
  st.nat = bboxOf(st.dist);
  const p = new URLSearchParams(location.search).get("sido");
  if (p && SIDO.some((s) => s[0] === p)) { st.sel = p; $("#sido").value = p; }
  showMine();
  await refresh();
})();
