// 회원 학교 지도. 학교 위치: geo/schools.json, 시군구 경계: geo/sigungu.json, 등록 집계: REGISTER_API(GET)
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const API = window.REGISTER_API || "";
const DEMO = !API || new URLSearchParams(location.search).has("demo");
// 학년도(3월 시작). 교직 연차와 근무 연수는 학년도로 센다. 서버(Code.gs)와 같은 방식이다.
const YEAR = (() => {
  const [y, m] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "numeric" }).format(new Date()).split("-").map(Number);
  return m >= 3 ? y : y - 1;
})();
const NEW_YEARS = 1, LOW_YEARS = 3;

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

// 내 등록: 등록 번호(no)가 있는 기록만 쓴다(번호 도입 전에 저장된 기록은 버린다).
const saved = (() => { try { const m = JSON.parse(localStorage.getItem("member") || "null"); return m && m.no != null ? m : null; } catch (e) { return null; } })();
if (!saved) localStorage.removeItem("member");
const st = { z: { k: 1, x: 0, y: 0 }, color: "n", kind: "", dist: [], nat: null, view: null, sel: "", schools: [], data: null, mine: DEMO ? null : saved, pick: null };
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

// 인원 색: 기본은 맑은 노랑에서 민트를 지나 파랑으로 진해지는 한 가지 척도(많을수록 진하다).
// 학교급을 고르면 고등학교는 보라, 중학교는 주황 척도로 바꾼다. 반투명 대신 단색으로 칠해 탁해지지 않게 한다.
const TONE = {
  "": { stops: [[255, 251, 214], [214, 240, 190], [146, 214, 196], [72, 178, 200], [38, 128, 186], [40, 84, 160]], label: "" },
  고: { stops: [[249, 245, 255], [222, 212, 246], [180, 162, 232], [138, 112, 214], [102, 74, 182]], label: "고등학교 " },
  중: { stops: [[255, 248, 232], [255, 225, 176], [252, 186, 118], [240, 138, 80], [204, 90, 58]], label: "중학교 " },
};
const tone = () => TONE[st.kind] || TONE[""];
const shade = (t) => {
  const c = tone().stops, x = Math.min(1, Math.max(0, t)) * (c.length - 1), i = Math.min(c.length - 2, Math.floor(x)), f = x - i;
  return `rgb(${c[i].map((v, k) => Math.round(v + (c[i + 1][k] - v) * f)).join(",")})`;
};
const ink = (t) => (t > 0.6 ? "#fff" : "#1f3b4d");
const vis = () => st.schools.filter((s) => !st.kind || s.kind === st.kind);
function count() {
  st.dist.forEach((d) => { d.n = 0; d.list = []; });
  for (const s of vis()) { const d = distOf(s.lat, s.lng); if (d) { d.n += s.n; d.list.push(s); } }
}
// 시군구 이름을 놓을 자리: 가장 큰 고리의 무게중심
function labelAt(d) {
  if (d.at) return d.at;
  let best = null, area = 0;
  for (const poly of d.p) { const ring = poly[0]; let a = 0, cx = 0, cy = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]; a += f; cx += (ring[j][0] + ring[i][0]) * f; cy += (ring[j][1] + ring[i][1]) * f; }
    if (Math.abs(a) > area) { area = Math.abs(a); best = [cy / (3 * a), cx / (3 * a)]; } }
  return (d.at = best || [(d.b[1] + d.b[3]) / 2, (d.b[0] + d.b[2]) / 2]);
}

function draw() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5), w = box.clientWidth, h = box.clientHeight;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  // 확대·이동: 경계선은 처음 맞춘 좌표 그대로 두고 캔버스 변환으로 키운다(districtAt도 이 변환으로 판정한다)
  const z = st.z; ctx.setTransform(dpr * z.k, 0, 0, dpr * z.k, dpr * z.x, dpr * z.y);
  ctx.lineJoin = "round";
  const P = st.view.P, max = Math.max(3, ...st.dist.map((d) => d.n));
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
    if (!on) fill = "rgba(229,231,235,.55)";
    else if (st.color === "n") fill = d.n ? shade(0.12 + 0.68 * Math.sqrt(d.n / max)) : "#fff";
    else { const v = sidoVal(sidoOfDist(d)); fill = v == null ? "#f3f4f7" : `rgba(${COLOR[st.color].rgb},${(0.12 + 0.75 * v).toFixed(3)})`; }
    ctx.fillStyle = fill;
    ctx.fill(d.path, "evenodd");
    ctx.lineWidth = (on ? 0.8 : 0.5) / z.k; ctx.strokeStyle = on ? "rgba(90,120,150,.32)" : "rgba(170,175,185,.3)";
    ctx.stroke(d.path);
  }
}

// 지도 색: 시도 단위 값(3명 미만 시도는 비움)을 0~1로 맞춘다
const COLOR = {
  new: { rgb: "234,124,150", label: "신규 비율", fmt: (r) => `${Math.round((r.newN / r.n) * 100)}%`, v: (r) => r.newN / r.n },
  low: { rgb: "238,172,92", label: "저경력 비율", fmt: (r) => `${Math.round((r.lowN / r.n) * 100)}%`, v: (r) => r.lowN / r.n },
  career: { rgb: "150,124,230", label: "평균 교직 연차", fmt: (r) => `${r.career}년차`, v: (r) => r.career },
  tenure: { rgb: "64,188,168", label: "이 학교 평균 근무", fmt: (r) => `${r.tenure}년째`, v: (r) => r.tenure },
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
  if (st.color === "n") { el.innerHTML = `<span>${tone().label}적음</span><i style="background:linear-gradient(90deg,${[0, 0.25, 0.5, 0.75, 1].map(shade).join(",")})"></i><span>많음</span>`; return; }
  const c = COLOR[st.color], rows = sidoRows();
  if (!rows.length) { el.innerHTML = `<span class="muted">지역마다 3명 이상 모이면 색으로 표시합니다.</span>`; return; }
  const vs = rows.map(c.v), lo = rows[vs.indexOf(Math.min(...vs))], hi = rows[vs.indexOf(Math.max(...vs))];
  el.innerHTML = `<span>${c.fmt(lo)}</span><i style="background:linear-gradient(90deg,rgba(${c.rgb},.12),rgba(${c.rgb},.87))"></i><span>${c.fmt(hi)}</span>`;
}

// 전국 보기에서 시도 원을 놓을 자리(서로 겹치지 않게 정한 대표 위치)
const SIDO_AT = {
  "서울특별시": [37.56, 126.98], "인천특별시": [37.45, 126.42], "인천광역시": [37.45, 126.42], "경기도": [37.2, 127.38],
  "강원특별자치도": [37.75, 128.3], "충청북도": [36.8, 127.8], "충청남도": [36.5, 126.78], "세종특별자치시": [36.66, 127.2],
  "대전광역시": [36.3, 127.42], "전북특별자치도": [35.72, 127.15], "전남광주통합특별시": [34.85, 126.95],
  "경상북도": [36.35, 128.75], "대구광역시": [35.87, 128.6], "울산광역시": [35.56, 129.33], "경상남도": [35.3, 128.25],
  "부산광역시": [35.12, 129.05], "제주특별자치도": [33.38, 126.55],
  "해외": [33.75, 129.15],   // 해외 학교: 남해 바다 위에 모아 둔다
};
function placePins() {
  const P0 = st.view.P, P = (la, lo) => { const [x, y] = P0(la, lo); return toScreen(x, y); };
  const mineKey = st.mine && `${st.mine.school}|${st.mine.region}`;
  if (!st.sel && st.z.k < NAMES_AT) {
    // 전국: 시도마다 원 하나, 안에 합계 하나
    const sum = {};
    for (const s of vis()) { const k = sidoOf(s.region); (sum[k] ||= { n: 0, schools: 0 }); sum[k].n += s.n; sum[k].schools++; }
    const max = Math.max(5, ...Object.values(sum).map((v) => v.n));
    const mineSido = st.mine && sidoOf(st.mine.region);
    sum["해외"] ||= { n: 0, schools: 0 };   // 해외는 등록이 없어도 지구 모양으로 보여 둔다
    // 인원 차이는 색으로 보이고, 크기는 조금만 키운다
    const items = Object.entries(sum).filter(([k]) => SIDO_AT[k]).map(([k, v]) => {
      const [x, y] = P(...SIDO_AT[k]), t = Math.sqrt(v.n / max), z = k === "해외" ? Math.max(30, Math.round(26 + 8 * t)) : Math.round(26 + 8 * t);
      return { k, v, t, z, x, y, w: Math.max(z, [...(k === "해외" ? "해외" : short(k))].length * 12 + 4) };
    });
    declutter(items);
    pinsEl.innerHTML = items.map(({ k, v, t, z, x, y }) => {
      if (k === "해외") {
        const g = z, tipText = v.n ? `해외 · 선생님 ${v.n}명, 학교 ${v.schools}곳` : "해외 학교(재외 한국학교 등)도 등록할 수 있습니다 · 눌러서 등록하기";
        return `<div class="pin sido globe${k === mineSido ? " me" : ""}" data-sido="해외" data-n="${v.n}" data-tip="${esc(tipText)}" style="transform:translate(${x}px,${y}px)">`
          + `<div class="d" style="width:${g}px;height:${g}px">${GLOBE}</div>${v.n ? `<b class="gn" style="left:${g * 0.32}px;top:${-g * 0.62}px">${v.n}</b>` : ""}<span class="sn" style="top:${g / 2 + 3}px">해외</span></div>`;
      }
      return `<div class="pin sido${k === mineSido ? " me" : ""}" data-sido="${esc(k)}" data-tip="${esc(short(k))} · 선생님 ${v.n}명, 학교 ${v.schools}곳" style="transform:translate(${x}px,${y}px)">`
        + `<div class="d" style="width:${z}px;height:${z}px;background:${shade(0.4 + 0.6 * t)};color:${ink(0.4 + 0.6 * t)}">${v.n}</div><span class="sn" style="top:${z / 2 + 3}px">${esc(short(k))}</span></div>`;
    }).join("");
    return;
  }
  // 시도: 시군구를 인원에 따라 색으로 칠하고, 학교 이름을 조금 위에 쓴 뒤 짧은 선으로 학교 자리를 가리킨다.
  // 이름이 겹치면 인원이 많은 학교부터 쓰고 나머지는 생략한다. 시군구를 누르면 그 안의 학교 목록이 모두 열린다.
  const list = vis().filter((s) => !st.sel || sidoOf(s.region) === st.sel)
    .sort((a, b) => (b.key === mineKey) - (a.key === mineKey) || b.n - a.n || a.name.localeCompare(b.name, "ko"));
  const W = box.clientWidth, H = box.clientHeight, LEAD = 14, taken = [], out = [];
  for (const s of list) {
    const [x, y] = P(s.lat, s.lng), label = shortName(s.name) + (s.n > 1 ? ` ${s.n}` : "");
    const w = [...label].length * 12.5 + 14, h = 22, r = [x - w / 2, y - LEAD - h, x + w / 2, y + 3];   // 이름은 위에, 선이 학교 자리를 가리킨다
    if (r[0] < 2 || r[2] > W - 2 || r[1] < 2 || r[3] > H - 2) continue;
    if (taken.some((q) => r[0] < q[2] + 3 && r[2] + 3 > q[0] && r[1] < q[3] + 2 && r[3] + 2 > q[1])) continue;
    taken.push(r);
    out.push(`<div class="pin nm${s.key === mineKey ? " me" : ""}" data-name="${esc(s.name)}" data-region="${esc(s.region)}" data-tip="${esc(s.name)} · ${esc(s.region.split(" ").slice(1).join(" "))} · 선생님 ${s.n}명 · 눌러서 학교 정보 보기" style="transform:translate(${x}px,${y}px)">`
      + `<div class="d">${esc(shortName(s.name))}${s.n > 1 ? `<em>${s.n}</em>` : ""}</div></div>`);
  }
  pinsEl.innerHTML = out.join("");
}
// 시도 원이 서로 겹치지 않게 조금씩 밀어 낸다. 원과 그 아래 이름을 한 상자로 보고, 겹치면 덜 겹친 축으로 반씩 민다.
// 휴대폰처럼 지도가 작으면 서울·인천·경기 원이 서로를 가리므로 필요하다. 지도가 크면 거의 움직이지 않는다.
function declutter(items) {
  const area = (p) => [p.x - p.w / 2, p.y - p.z / 2, p.x + p.w / 2, p.y + p.z / 2 + 16];
  for (let it = 0; it < 80; it++) {
    let moved = false;
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
      const a = area(items[i]), b = area(items[j]);
      const ox = Math.min(a[2], b[2]) - Math.max(a[0], b[0]) + 2, oy = Math.min(a[3], b[3]) - Math.max(a[1], b[1]) + 2;
      if (ox <= 0 || oy <= 0) continue;
      moved = true;
      const p = items[i], q = items[j];
      if (ox < oy) { const d = (p.x <= q.x ? -1 : 1) * ox / 2; p.x += d; q.x -= d; }
      else { const d = (p.y <= q.y ? -1 : 1) * oy / 2; p.y += d; q.y -= d; }
    }
    if (!moved) break;
  }
}
// 해외 원: 위선과 경선을 그린 지구 모양
const GLOBE = `<svg viewBox="0 0 40 40" aria-hidden="true"><ellipse cx="20" cy="20" rx="8.5" ry="19"/><path d="M20 1v38M1 20h38M4.2 10.5h31.6M4.2 29.5h31.6"/><circle cx="20" cy="20" r="19"/></svg>`;
const shortName = (n) => String(n).replace(/고등학교$/, "고").replace(/중학교$/, "중");
// 시군구의 학교 목록
function openDist(d) { openList(`${short(sidoOfDist(d))} ${d.name}`, d.list); }
// 해외 학교 목록: 나라·도시를 함께 적는다
function openAbroad() { openList("해외", vis().filter((s) => sidoOf(s.region) === "해외"), true); }
function openList(title, items, where) {
  const el = $("#dlist"), list = [...items].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, "ko"));
  const n = list.reduce((a, s) => a + s.n, 0);
  el.innerHTML = `<div class="dl-head"><b>${esc(title)}</b><small>선생님 ${n}명 · 학교 ${list.length}곳</small><button type="button" class="dl-x" aria-label="닫기">✕</button></div>`
    + `<ul>${list.map((s, i) => `<li><button type="button" data-i="${i}"><span>${esc(s.name)}${where ? `<small class="dl-w">${esc(s.region.split(" ").slice(1).join(" "))}</small>` : ""}</span><em>${s.n}명</em></button></li>`).join("")}</ul>`;
  el.hidden = false; $("#tip").hidden = true;
  el.onclick = (e) => {
    if (e.target.closest(".dl-x")) { el.hidden = true; return; }
    const b = e.target.closest("button[data-i]"); if (!b) return;
    const s = list[b.dataset.i]; window.SchoolCard.open({ name: s.name, region: s.region });
  };
}
function render() { draw(); placePins(); scaleLegend(); zoomUI(); }
function setView() {
  $("#dlist").hidden = true;
  st.z = { k: 1, x: 0, y: 0 }; lastW = box.clientWidth;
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
  const s = sidoOfDist(d), zoomed = st.z.k > 1.001;
  if ((st.sel === s || st.z.k >= NAMES_AT) && d.n) { openDist(d); return; }
  if (st.sel === s && zoomed) return;   // 확대한 채로 빈 곳을 눌러도 전국으로 돌아가지 않는다
  st.sel = st.sel === s ? "" : s; $("#sido").value = st.sel; setView(); kpis();
});
cv.addEventListener("mousemove", (e) => {
  if (pts.size) return;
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
  if (p.dataset.sido === "해외") {
    $("#tip").hidden = true;
    if (+p.dataset.n) openAbroad();
    else { $("#abroad").open = true; $("#reg").scrollIntoView({ behavior: "smooth", block: "start" }); }
  }
  else if (p.dataset.sido) { st.sel = p.dataset.sido; $("#sido").value = st.sel; setView(); kpis(); $("#tip").hidden = true; }
  else if (p.dataset.dist) { const d = st.dist.find((x) => x.c === p.dataset.dist); if (d) openDist(d); }
  else if (p.dataset.name) { $("#tip").hidden = true; window.SchoolCard.open({ name: p.dataset.name, region: p.dataset.region }); }
});
$("#color").addEventListener("change", (e) => { st.color = e.target.value; render(); });
$("#kind").addEventListener("change", (e) => { st.kind = e.target.value; count(); render(); kpis(); });
$("#sido").addEventListener("change", (e) => { st.sel = e.target.value; setView(); kpis(); });
let lastW = 0;   // 휴대폰에서 주소창이 접힐 때 생기는 높이 변화로는 다시 맞추지 않는다
window.addEventListener("resize", () => { if (st.view && box.clientWidth !== lastW) { lastW = box.clientWidth; setView(); } });

// ---------- 확대·축소와 이동 ----------
// 휠·트랙패드 핀치·두 손가락 핀치로 확대하고, 확대한 뒤에는 끌어서 옮긴다. 오른쪽 위 버튼으로도 조절한다.
// 2.5배 이상 확대하면 전국 보기에서도 학교 이름을 보여 준다.
const ZMAX = 16, NAMES_AT = 2.5;
const toScreen = (x, y) => [x * st.z.k + st.z.x, y * st.z.k + st.z.y];
function clampZ() {
  const w = box.clientWidth, h = box.clientHeight, z = st.z;
  z.k = Math.min(ZMAX, Math.max(1, z.k));
  z.x = Math.min(0, Math.max(w - w * z.k, z.x)); z.y = Math.min(0, Math.max(h - h * z.k, z.y));
}
let raf = 0;
const redraw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); placePins(); zoomUI(); }); };
function zoomAt(f, cx, cy) {
  const z = st.z, k = Math.min(ZMAX, Math.max(1, z.k * f));
  if (Math.abs(k - z.k) < 1e-6) return false;
  z.x = cx - (cx - z.x) * (k / z.k); z.y = cy - (cy - z.y) * (k / z.k); z.k = k;
  clampZ(); $("#tip").hidden = true; redraw();
  return true;
}
function zoomUI() {
  const k = st.z.k;
  box.classList.toggle("zoomed", k > 1.001);
  $("#zIn").disabled = k >= ZMAX - 1e-6;
  $("#zOut").disabled = k <= 1.001 && !st.sel;
  $("#zHome").hidden = k <= 1.001 && !st.sel;
}
const toNation = () => { st.sel = ""; $("#sido").value = ""; setView(); kpis(); };
$("#zIn").onclick = () => zoomAt(2, box.clientWidth / 2, box.clientHeight / 2);
$("#zOut").onclick = () => { if (st.z.k > 1.001) zoomAt(0.5, box.clientWidth / 2, box.clientHeight / 2); else if (st.sel) toNation(); };
$("#zHome").onclick = toNation;
box.addEventListener("wheel", (e) => {
  if (e.target.closest(".dlist")) return;
  const r = box.getBoundingClientRect(), dy = e.deltaY * (e.deltaMode === 1 ? 40 : 1);
  const f = Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.002));   // ctrlKey: 트랙패드 핀치
  if (zoomAt(f, e.clientX - r.left, e.clientY - r.top) || e.ctrlKey) e.preventDefault();   // 더 줄일 수 없으면 화면이 그대로 스크롤된다
}, { passive: false });
// 끌기와 핀치: 누른 손가락(포인터)마다 위치를 두고, 개수가 바뀔 때마다 기준을 다시 잡는다
const pts = new Map(); let drag = null, moved = false;
function gest() {
  const v = [...pts.values()], r = box.getBoundingClientRect();
  const c = v.reduce((a, p) => [a[0] + p[0] / v.length, a[1] + p[1] / v.length], [0, 0]);
  return { c: [c[0] - r.left, c[1] - r.top], d: v.length > 1 ? Math.hypot(v[0][0] - v[1][0], v[0][1] - v[1][1]) : 0 };
}
const rebase = () => { drag = { ...gest(), x: st.z.x, y: st.z.y, k: st.z.k }; };
box.addEventListener("pointerdown", (e) => {
  if (!pts.size) moved = false;
  if (e.button > 0 || e.target.closest(".dlist, .zoom")) return;
  pts.set(e.pointerId, [e.clientX, e.clientY]);
  rebase();
});
window.addEventListener("pointermove", (e) => {
  if (!pts.has(e.pointerId)) return;
  pts.set(e.pointerId, [e.clientX, e.clientY]);
  const g = gest(), z = st.z;
  const k = Math.min(ZMAX, Math.max(1, g.d && drag.d ? (drag.k * g.d) / drag.d : drag.k));
  if (!moved && Math.hypot(g.c[0] - drag.c[0], g.c[1] - drag.c[1]) < 5 && Math.abs(k / drag.k - 1) < 0.03) return;
  moved = true; box.classList.add("dragging");
  z.k = k; z.x = g.c[0] - ((drag.c[0] - drag.x) * k) / drag.k; z.y = g.c[1] - ((drag.c[1] - drag.y) * k) / drag.k;
  clampZ(); $("#tip").hidden = true; redraw();
});
// 끌기를 다른 요소 위에서 끝내면 click이 생기지 않으므로, 손을 뗀 직후에 끌기 표시를 지운다
const lift = (e) => { if (!pts.delete(e.pointerId)) return; if (pts.size) rebase(); else { box.classList.remove("dragging"); setTimeout(() => (moved = false), 0); } };
window.addEventListener("pointerup", lift); window.addEventListener("pointercancel", lift);
// 끌고 난 뒤의 누르기는 지역 선택이나 학교 열기로 처리하지 않는다
box.addEventListener("click", (e) => { if (moved) { moved = false; e.stopPropagation(); e.preventDefault(); } }, true);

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
  count();
  setView(); kpis(); stats();
}
function kpis() {
  const d = st.data; if (!d) return;
  const list = vis().filter((s) => !st.sel || sidoOf(s.region) === st.sel);
  $("#kT").textContent = list.reduce((a, s) => a + s.n, 0).toLocaleString();
  $("#kS").textContent = list.length.toLocaleString();
  const r = st.sel ? (d.sido || []).find((x) => x.sido === st.sel) || {} : { newN: d.newTotal, lowN: d.lowTotal };
  $("#kN").textContent = !st.kind && r.newN != null ? `${r.newN}명` : "-";   // 신규·저경력은 학교급별로 집계하지 않는다
  $("#kL").textContent = !st.kind && r.lowN != null ? `${r.lowN}명` : "-";
  const tn = st.schools.reduce((x, s) => x + s.n, 0);
  $("#heroStat").hidden = !tn;
  $("#heroStat").innerHTML = `지금 <b>${tn.toLocaleString()}</b>명의 선생님, <b>${st.schools.length.toLocaleString()}</b>개 학교가 함께하고 있습니다.`;
}
function stats() {
  const d = st.data, min = d.rules?.minCell ?? 3;
  const rows = [...(d.sido || [])].sort((a, b) => b.n - a.n);
  const maxN = Math.max(1, ...rows.map((r) => r.n));
  const pctCell = (k, r, cls) => { const p = Math.round((r[k] / r.n) * 100); return `<td class="barcell" data-l="${cls === "new" ? "신규(1년차)" : "저경력(3년차 이하)"}"><span class="hbar ${cls}" style="width:${p * 0.8}px"></span>${r[k]}명 <span class="muted">(${p}%)</span></td>`; };
  $("#sidoTable").innerHTML = `<thead><tr><th>지역</th><th class="num">선생님</th><th>신규(1년차)</th><th>저경력(3년차 이하)</th><th class="num">평균 교직 연차</th><th class="num">이 학교 평균 근무</th></tr></thead><tbody>`
    + rows.map((r) => `<tr><td class="sd">${esc(short(r.sido))}</td>`
      + `<td class="num" data-l="선생님"><span class="hbar" style="width:${Math.round((r.n / maxN) * 60)}px"></span>${r.n}</td>`
      + (r.career == null ? `<td colspan="4" class="muted">${min}명 미만이라 표시하지 않습니다.</td>`
        : pctCell("newN", r, "new") + pctCell("lowN", r, "low") + `<td class="num" data-l="평균 교직 연차">${r.career}년차</td><td class="num" data-l="이 학교 평균 근무">${r.tenure}년째</td>`)
      + `</tr>`).join("") + `</tbody>` + (rows.length ? "" : `<tbody><tr><td colspan="6" class="muted">아직 등록한 선생님이 없습니다.</td></tr></tbody>`);
  bars("#dCareer", ["1년차(신규)", "2~3년차", "4~10년차", "11~20년차", "21~30년차", "31년차 이상"], d.career);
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
  const schools = {}, sido = {}, career = [0, 0, 0, 0, 0, 0], tenure = [0, 0, 0, 0, 0];
  let newTotal = 0, lowTotal = 0;
  for (const r of list) {
    const k = `${r.school}|${r.region}`;
    (schools[k] ||= [r.school, r.region, r.kind, r.lat, r.lng, 0])[5]++;
    const c = YEAR - r.hire + 1, t = YEAR - r.move + 1, s = (sido[sidoOf(r.region)] ||= { n: 0, newN: 0, lowN: 0, c: 0, t: 0 });
    s.n++; s.c += c; s.t += t;
    if (c <= NEW_YEARS) { s.newN++; newTotal++; }
    if (c <= LOW_YEARS) { s.lowN++; lowTotal++; }
    career[c <= 1 ? 0 : c <= 3 ? 1 : c <= 10 ? 2 : c <= 20 ? 3 : c <= 30 ? 4 : 5]++;
    tenure[Math.min(Math.max(t, 1), 5) - 1]++;
  }
  return {
    ok: true, total: list.length, newTotal, lowTotal, schools: Object.values(schools), career, tenure, rules: { minCell: 3, newYears: NEW_YEARS, lowYears: LOW_YEARS },
    sido: Object.entries(sido).map(([k, s]) => s.n >= 3 ? { sido: k, n: s.n, newN: s.newN, lowN: s.lowN, career: Math.round((s.c / s.n) * 10) / 10, tenure: Math.round((s.t / s.n) * 10) / 10 } : { sido: k, n: s.n }),
  };
}

async function refresh() {
  if (DEMO) return apply(demoData(st.mine));
  try {
    const d = await (await fetch(API)).json();
    if (!d.ok) throw new Error(d.error);
    apply(d);
  } catch (e) {
    say("err", "등록 현황을 불러오지 못했습니다. 잠시 뒤 새로고침해 주세요.");
  }
}

// ---------- 등록 ----------
// 화면 상태: mode가 new(처음 등록), edit(고치기), move(학교 옮기기)
let GEO = [];
const say = (kind, text) => { $("#msg").className = "msg " + kind; $("#msg").textContent = text; };
function years(sel, from) {
  $(sel).innerHTML = `<option value="">선택</option>` + Array.from({ length: YEAR - from + 1 }, (_, i) => YEAR - i).map((y) => `<option>${y}</option>`).join("");
}
function calc() {
  const h = +$("#hire").value, m = +$("#move").value;
  if (h && m && m < h) { $("#calc").innerHTML = `전입연도는 임용연도보다 빠를 수 없습니다.`; return false; }
  const c = YEAR - h + 1;
  const tag = c <= NEW_YEARS ? " · 신규" : c <= LOW_YEARS ? " · 저경력" : "";
  $("#calc").innerHTML = h && m ? `${YEAR}학년도 기준 교직 <b>${c}년차</b>${tag}, 이 학교 <b>${YEAR - m + 1}년째</b>` : "";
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
    || (e.target.value.trim().length >= 2 ? `<p class="muted">찾는 학교가 없습니다. 중학교와 고등학교만 등록할 수 있습니다. 온라인학교처럼 목록에 없는 학교는 <a href="https://github.com/informatic-hub/school-calendar/blob/main/corrections/README.md#등록-검색에-없는-학교-schoolscsv" target="_blank" rel="noopener">더해 달라고 요청</a>할 수 있습니다.</p>` : "");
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
// 해외 학교: 목록 대신 이름·나라·도시를 직접 받는다. 지역은 '해외 나라 도시'로 저장한다.
$("#abGo").onclick = () => {
  const clean = (v) => v.trim().replace(/\s+/g, " ").replace(/^[=+\-@]+/, "");
  const name = clean($("#abName").value), country = clean($("#abCountry").value).replace(/\s/g, ""), city = clean($("#abCity").value).replace(/\s/g, "");
  if (!name || !country) return say("err", "해외 학교는 학교 이름과 나라를 적어 주세요.");
  choose([name, ["해외", country, city].filter(Boolean).join(" "), 0, 0, $("#abKind").value]);
  $("#abroad").open = false; say("", "");
};
$("#hire").addEventListener("change", calc);
$("#move").addEventListener("change", calc);

async function post(body) {
  const code = $("#code").value.trim();
  if (!code) throw new Error("모임 코드를 넣어 주세요. 커뮤니티 단체방에서 안내한 코드입니다.");
  localStorage.setItem("joincode", code);
  if (DEMO) return demoReply(body);
  const r = await fetch(API, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ ...body, code }) });
  const d = await r.json();
  if (!d.ok) throw new Error(d.error || "처리하지 못했습니다.");
  return d;
}
// 예시 화면: 서버 대신 같은 모양의 답을 만든다
function demoReply(b) {
  if (b.action === "save" || b.action === "move") {
    const sido = sidoOf(b.region);
    return { ok: true, demo: true, updated: b.no != null, record: { ...b, sido, no: b.no ?? "0027", sidoRank: st.mine?.sidoRank || 5, kindRank: st.mine?.kindRank || 18, joined: st.mine?.joined || new Date().toISOString().slice(0, 10) } };
  }
  if (b.action === "load") throw new Error("예시 화면에서는 불러올 수 없습니다.");
  return { ok: true, demo: true };
}
function remember(rec) {
  st.mine = { no: rec.no, school: rec.school, region: rec.region, kind: rec.kind, lat: rec.lat, lng: rec.lng, hire: rec.hire, move: rec.move,
    sido: rec.sido || sidoOf(rec.region), sidoRank: rec.sidoRank, kindRank: rec.kindRank, joined: rec.joined,
    joinSido: rec.joinSido || rec.sido || sidoOf(rec.region), joinKind: rec.joinKind || rec.kind };
  if (!DEMO) localStorage.setItem("member", JSON.stringify(st.mine));   // 예시 화면의 가짜 번호는 저장하지 않는다
  window.CommunityHeader?.refresh();
}
function forget() {
  st.mine = null;
  if (!DEMO) localStorage.removeItem("member");
  window.CommunityHeader?.refresh();
}
// 카드는 등록할 때의 지역·학교급으로 그린다(학교를 옮겨도 그대로)
const cardOf = (m) => ({ no: m.no, sido: m.joinSido || m.sido || sidoOf(m.region), kind: m.joinKind || m.kind, sidoRank: m.sidoRank, kindRank: m.kindRank, joined: m.joined });
function setMode(mode) {
  st.mode = mode;
  const m = st.mine;
  $("#form").hidden = mode === "view";
  $("#mine").hidden = !m || mode !== "view";
  $("#loadWrap").hidden = !!m || mode !== "new";
  $("#regTitle").textContent = { new: "등록하기", edit: "내 등록 고치기", move: "학교 옮기기", view: "내 등록" }[mode];
  $("#hire").disabled = mode === "move";
  $("#moveHint").hidden = mode !== "move";
  $("#submit").textContent = { new: "등록하고 번호 받기", edit: "고친 내용 저장", move: "새 학교로 옮기기" }[mode] || "";
  $("#cancel").hidden = mode === "new";
  st.pick = null; $("#chosen").hidden = true; $("#q").parentElement.hidden = false; $("#q").value = ""; $("#list").innerHTML = "";
  if (mode === "edit") { choose([m.school, m.region, m.lat, m.lng, m.kind]); $("#hire").value = m.hire; $("#move").value = m.move; }
  else if (mode === "move") { $("#hire").value = m.hire; $("#move").value = YEAR; }
  else { $("#hire").value = ""; $("#move").value = ""; }
  calc();
  if (mode === "view") showMine();
}
$("#form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!calc()) return say("err", "학교, 임용연도, 전입연도를 모두 골라 주세요.");
  const s = st.pick;
  const rec = { school: s[0], region: s[1], kind: s[4], lat: s[2], lng: s[3], hire: +$("#hire").value, move: +$("#move").value };
  if (st.mine) { rec.no = st.mine.no; rec.owner = st.mine.school; }
  else if (sessionStorage.getItem("founder")) rec.founder = true;   // 운영자 링크(#founder)로 들어온 첫 등록만 0번
  if (st.mode === "move" && st.mine && rec.school === st.mine.school && rec.region === st.mine.region) return say("err", "지금 등록된 학교와 같습니다. 새 학교를 골라 주세요.");
  $("#submit").disabled = true; say("", "저장하는 중입니다.");
  try {
    const r = await post({ action: st.mode === "move" ? "move" : "save", ...rec });
    const wasNew = !r.updated;
    remember(r.record);
    say("ok", r.demo ? "예시 화면이라 서버에는 저장되지 않았습니다. 지도에는 표시해 두었습니다."
      : st.mode === "move" ? "새 학교로 옮겼습니다. 등록 번호는 그대로입니다." : wasNew ? `등록했습니다. 등록 번호는 ${st.mine.no}입니다.` : "고친 내용을 저장했습니다.");
    setMode("view");
    if (wasNew) window.WelcomeCard.open(cardOf(st.mine), { fresh: true });
    await refresh();
    st.sel = sidoOf(rec.region); $("#sido").value = st.sel; setView(); kpis();
  } catch (err) {
    say("err", err.message);
  } finally { $("#submit").disabled = false; }
});
$("#cancel").onclick = () => setMode(st.mine ? "view" : "new");
// 등록 번호로 불러오기
async function loadNo(no, owner) {
  if (!owner) return say("err", "등록한 학교 이름을 함께 입력해 주세요.");
  try {
    const r = await post({ action: "load", no, owner });
    remember(r.record);
    $("#noIn").value = ""; $("#ownIn").value = ""; $("#found").innerHTML = ""; $("#fq").value = "";
    say("ok", `${st.mine.no}번 등록을 불러왔습니다. 고치거나 학교를 옮길 수 있습니다.`); setMode("view");
  } catch (err) { say("err", err.message); }
}
$("#noGo").onclick = () => {
  const v = $("#noIn").value.trim();
  if (!/^\d{1,4}$/.test(v)) return say("err", "등록 번호는 네 자리 숫자입니다.");
  loadNo(v.padStart(4, "0"), $("#ownIn").value.trim());
};
["#noIn", "#ownIn"].forEach((q) => $(q).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("#noGo").click(); } }));
// 번호를 잊었을 때: 학교로 그 학교의 등록 목록을 받아 자기 것을 고른다
$("#fq").addEventListener("input", (e) => {
  const r = search(e.target.value);
  $("#found").innerHTML = "";
  $("#flist").innerHTML = r.map((s, i) => `<button type="button" data-i="${i}">${esc(s[0])}<small>${esc(s[1])}</small></button>`).join("")
    || (e.target.value.trim().length >= 2 ? `<p class="muted">찾는 학교가 없습니다.</p>` : "");
  $("#flist").onclick = (ev) => { const btn = ev.target.closest("button"); if (btn) findMine(r[btn.dataset.i]); };
});
async function findMine(s) {
  $("#flist").innerHTML = ""; $("#fq").value = s[0];
  try {
    if (DEMO) throw new Error("예시 화면에서는 찾을 수 없습니다.");
    const r = await post({ action: "find", school: s[0], region: s[1] });
    if (!r.list.length) { $("#found").innerHTML = `<p class="muted">${esc(s[0])}에 등록한 선생님이 없습니다. 위에서 새로 등록해 주세요.</p>`; return; }
    $("#found").innerHTML = `<p class="muted">${esc(s[0])}의 등록 ${r.list.length}건입니다. 임용연도와 전입연도로 내 등록을 고르세요.</p>`
      + r.list.map((m) => `<button type="button" data-no="${esc(m.no)}">No.${esc(m.no)} · 임용 ${m.hire}년 · 전입 ${m.move}년<small>${esc(m.at)} 등록</small></button>`).join("");
    $("#found").onclick = (ev) => { const btn = ev.target.closest("button[data-no]"); if (btn) loadNo(btn.dataset.no, s[0]); };
  } catch (err) { say("err", err.message); }
}
function showMine() {
  const m = st.mine; if (!m) return;
  const c = YEAR - m.hire + 1;
  $("#mine").innerHTML = `<div class="mine-no"><span>등록 번호</span><b>No.${esc(m.no)}</b></div>`
    + `<b>${esc(m.school)}</b> <span class="muted">${esc(m.region)}</span>`
    + `<br>교직 ${c}년차${c <= NEW_YEARS ? "(신규)" : c <= LOW_YEARS ? "(저경력)" : ""}, 이 학교 ${YEAR - m.move + 1}년째`
    + `<button type="button" id="myCard" class="go">내 등록 카드 보기</button>`
    + `<div class="row"><button id="mv">학교 옮기기</button><button id="edit">고치기</button><button id="del">지우기</button><button id="mySchool">우리 학교 정보</button></div>`
    + `<small class="muted">다른 기기에서는 '등록 번호로 불러오기'에 번호 ${esc(m.no)}와 학교 이름을 입력하면 됩니다.</small>`;
  $("#myCard").onclick = () => window.WelcomeCard.open(cardOf(m));
  $("#mySchool").onclick = () => window.SchoolCard.open({ name: m.school, region: m.region });
  $("#mv").onclick = () => setMode("move");
  $("#edit").onclick = () => setMode("edit");
  $("#del").onclick = async () => {
    if (!confirm(`${m.no}번 등록을 지울까요? 지도와 통계에서 빠지고, 같은 번호는 다시 받을 수 없습니다.`)) return;
    try {
      await post({ action: "delete", no: m.no, owner: m.school });
      forget();
      say("ok", "등록을 지웠습니다."); setMode("new"); refresh();
    } catch (err) { say("err", err.message); }
  };
}

// ---------- 시작 ----------
(async function init() {
  $("#demo").hidden = !DEMO;
  years("#hire", 1975); years("#move", 1975);
  // 단체방 안내 링크(members.html#code=모임코드)로 들어오면 코드를 자동으로 채운다.
  // 해시(#)는 서버로 전송되지 않는다. 읽은 뒤 주소창에서 지워 화면 캡처나 링크 재공유로 퍼지지 않게 한다.
  const hp = new URLSearchParams(location.hash.slice(1));
  // 운영자 링크는 0번을 새로 받는 자리다. 이 기기에 남은 예전 등록 기억은 지운다(서버 기록은 그대로).
  if (hp.has("founder")) { sessionStorage.setItem("founder", "1"); forget(); }
  const linkCode = hp.get("code");
  if (linkCode) {
    localStorage.setItem("joincode", linkCode.trim());
    history.replaceState(null, "", location.pathname + location.search);
  }
  $("#code").value = localStorage.getItem("joincode") || "";
  $("#sido").innerHTML = `<option value="">전국</option>` + SIDO.map((s) => `<option value="${s[0]}">${s[1]}</option>`).join("");
  const [sg, geo, extra] = await Promise.all([fetch("geo/sigungu.json").then((r) => r.json()), fetch("geo/schools.json").then((r) => r.json()),
    fetch("geo/schools-extra.json").then((r) => r.json()).catch(() => ({ schools: [] }))]);   // 위치 자료에 없는 온라인학교
  GEO = geo.schools.concat(extra.schools.map((s) => s.slice(0, 5))); $("#ref").textContent = geo.reference_date || "";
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
  setMode(st.mine ? "view" : "new");
  if (hp.has("founder")) history.replaceState(null, "", location.pathname + location.search + "#reg");
  const showCard = () => { if (location.hash === "#mycard" && st.mine) { window.WelcomeCard.open(cardOf(st.mine)); $("#reg").scrollIntoView(); } };
  showCard(); window.addEventListener("hashchange", showCard);
  window.openMyCard = () => { if (st.mine) window.WelcomeCard.open(cardOf(st.mine)); };
  await refresh();
})();
