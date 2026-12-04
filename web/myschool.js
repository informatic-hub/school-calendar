// 우리 학교 학사일정. 회원 학교 지도에 등록한 학교(localStorage "member")의 일정을
// 학사일정 데이터(data/index.json, data/<학년도>/<교육청>.json)에서 찾아 보여 준다.
// 학사일정 캘린더(app.js)와 회원 학교 지도(members.js)가 함께 사용한다.
(function () {
  // 일정 종류별 색. pastel은 배경, deep은 막대·칸 색, ink는 글자색.
  const KC = {
    midterm: { label: "중간고사", rgb: "150,124,230", pastel: "#efebfc", ink: "#5b47b5" },
    final: { label: "기말고사", rgb: "234,124,150", pastel: "#fdedf1", ink: "#b23d5c" },
    summer_break: { label: "여름방학", rgb: "64,188,168", pastel: "#e4f6f2", ink: "#1f7e6f" },
    winter_break: { label: "겨울방학", rgb: "92,164,232", pastel: "#e7f1fc", ink: "#2f6fae" },
    spring_break: { label: "학년말 방학", rgb: "238,172,92", pastel: "#fdf2e3", ink: "#a2621a" },
  };
  const OFFICE_SIDO = { B10: "서울특별시", C10: "부산광역시", D10: "대구광역시", E10: "인천광역시", F10: "전남광주통합특별시",
    G10: "대전광역시", H10: "울산광역시", I10: "세종특별자치시", J10: "경기도", K10: "강원특별자치도", M10: "충청북도",
    N10: "충청남도", P10: "전북특별자치도", Q10: "전남광주통합특별시", R10: "경상북도", S10: "경상남도", T10: "제주특별자치도" };
  const ALIAS = { "광주광역시": "전남광주통합특별시", "전라남도": "전남광주통합특별시", "강원도": "강원특별자치도", "전라북도": "전북특별자치도" };
  const WD = ["일", "월", "화", "수", "목", "금", "토"];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const D = (s) => new Date(s + "T00:00:00");
  const md = (s) => { const d = D(s); return `${d.getMonth() + 1}.${d.getDate()}(${WD[d.getDay()]})`; };
  const today = () => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate()); };
  const curYear = () => { const t = new Date(); return t.getMonth() >= 2 ? t.getFullYear() : t.getFullYear() - 1; };

  // 데이터 경로는 이 스크립트 위치를 기준으로 한다(홈 화면 /에서 불러도 /school-calendar/data/를 읽게).
  const BASE = document.currentScript ? new URL(".", document.currentScript.src).href : "";
  const cache = {};
  const json = (url) => (cache[url] ||= fetch(BASE + url).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }));

  function member() {
    try { return JSON.parse(localStorage.getItem("member") || "null"); } catch (e) { return null; }
  }
  function officesOf(m) {
    const s = String(m.region || "").split(" ")[0];
    const sido = ALIAS[s] || s;
    return Object.keys(OFFICE_SIDO).filter((o) => OFFICE_SIDO[o] === sido);
  }

  // 학교와 그 학년도 일정을 찾는다. 반환: { office, code, name, course, events: [...] } 또는 null
  async function find(m, year) {
    if (!m) return null;
    const idx = await json("data/index.json");
    const y = String(year || curYear());
    const sg = String(m.region || "").split(" ").slice(1).join(" ");
    for (const o of m.office ? [m.office] : officesOf(m)) {
      if (!idx.years[y]?.[o]) continue;
      const d = await json(`data/${y}/${o}.json`);
      let i = m.code ? d.schools.findIndex((s) => s[0] === m.code) : -1;
      if (i < 0) i = d.schools.findIndex((s) => s[1] === m.school && (!sg || s[5] === sg));
      if (i < 0) i = d.schools.findIndex((s) => s[1] === m.school);
      if (i < 0) continue;
      const s = d.schools[i];
      const events = d.events.filter((e) => e[0] === i)
        .map((e) => ({ kind: e[1], term: e[2], start: e[3], end: e[4], grades: e[5], label: e[6], fixed: e[7] }))
        .sort((a, b) => (a.start < b.start ? -1 : 1));
      return { office: o, code: s[0], name: s[1], course: s[2], sigungu: s[5], year: y, events };
    }
    return null;
  }

  const title = (e) => (e.term ? `${e.term}학기 ` : "") + (KC[e.kind]?.label || e.label);
  const gtext = (g) => (!g || g === "123" ? "" : g.split("").join("·") + "학년");

  const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  // 한 해를 원으로 그린다. 12시 방향이 3월 1일이고 시계 방향으로 다음 해 2월 말까지 돈다.
  function ring(info, nx) {
    const y = Number(info.year);
    const a = new Date(y, 2, 1), b = new Date(y + 1, 2, 1), span = b - a;
    const frac = (s) => Math.max(0, Math.min(1, (D(s) - a) / span));
    const C = 110, R = 84, W = 20;
    const pt = (f, r) => { const t = f * 2 * Math.PI - Math.PI / 2; return [C + r * Math.cos(t), C + r * Math.sin(t)]; };
    const arc = (f0, f1, r) => {
      const [x0, y0] = pt(f0, r), [x1, y1] = pt(f1, r);
      return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${f1 - f0 > 0.5 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
    };
    let g = `<circle cx="${C}" cy="${C}" r="${R}" fill="none" stroke="#eef0f4" stroke-width="${W}"/>`;
    // 달 경계와 이름
    for (let i = 0; i < 12; i++) {
      const f = (new Date(y, 2 + i, 1) - a) / span, fm = (new Date(y, 2 + i, 15) - a) / span;
      const [x0, y0] = pt(f, R - W / 2 - 1), [x1, y1] = pt(f, R + W / 2 + 1);
      g += `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="#fff" stroke-width="1.5"/>`;
      const [tx, ty] = pt(fm, R + W / 2 + 11);
      g += `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" class="ms-mlab">${((2 + i) % 12) + 1}</text>`;
    }
    for (const e of info.events) {
      if (!KC[e.kind]) continue;
      const f0 = frac(e.start), f1 = Math.max(f0 + 0.006, frac(e.end) + 1 / 365);
      g += `<path d="${arc(f0, f1, R)}" fill="none" stroke="rgb(${KC[e.kind].rgb})" stroke-width="${W}" stroke-linecap="butt"${nx && nx.e === e ? ' class="ms-hot"' : ""}><title>${esc(title(e))} ${md(e.start)}~${md(e.end)}</title></path>`;
    }
    const t = today();
    if (t >= a && t < b) {
      const [ox, oy] = pt(frac(isoOf(t)), R);
      g += `<circle cx="${ox.toFixed(1)}" cy="${oy.toFixed(1)}" r="7" fill="#111827" stroke="#fff" stroke-width="3"/>`;
    }
    const c = nx ? KC[nx.e.kind] : null;
    const center = nx
      ? `<text x="${C}" y="${C - 22}" class="ms-c1" fill="${c.ink}">${esc(title(nx.e))}</text>`
        + `<text x="${C}" y="${C + 14}" class="ms-c2">${nx.text}</text>`
        + `<text x="${C}" y="${C + 36}" class="ms-c3">${md(nx.e.start)} ~ ${md(nx.e.end)}</text>`
      : `<text x="${C}" y="${C + 6}" class="ms-c1">${info.year}학년도</text>`;
    return `<svg class="ms-ring" viewBox="0 0 ${C * 2} ${C * 2}" role="img" aria-label="${info.year}학년도 학사일정">${g}${center}</svg>`;
  }

  function nextOf(info) {
    const t = today();
    const cur = info.events.find((e) => KC[e.kind] && D(e.start) <= t && t <= D(e.end));
    if (cur) return { e: cur, text: "진행 중" };
    const nx = info.events.find((e) => KC[e.kind] && D(e.start) > t);
    if (nx) { const n = Math.round((D(nx.start) - t) / 86400000); return { e: nx, text: n === 0 ? "오늘" : `D-${n}` }; }
    return null;
  }

  // el에 우리 학교 일정 카드를 그린다. opts.link: 캘린더 링크를 붙일지
  async function render(el, opts = {}) {
    let m = opts.member || member();
    if (m && opts.code) m = { ...m, code: opts.code, office: opts.office };
    if (!el) return null;
    if (!m) { el.hidden = true; return null; }
    el.hidden = false;
    el.innerHTML = `<p class="ms-loading">${esc(m.school)} 학사일정을 불러오는 중입니다.</p>`;
    let info = null;
    try { info = await find(m, opts.year); } catch (e) { /* 아래에서 안내 */ }
    if (!info) {
      el.innerHTML = `<div class="ms-side"><span class="ms-eyebrow">우리 학교 학사일정</span><h3>${esc(m.school)}</h3>`
        + `<p class="ms-empty">아직 이 학교의 학사일정을 찾지 못했습니다. 나이스에 일정이 올라오면 매주 자동으로 반영됩니다.</p></div>`;
      return null;
    }
    const nx = nextOf(info), t = today();
    const rows = info.events.filter((e) => KC[e.kind]).map((e) => {
      const c = KC[e.kind], past = D(e.end) < t;
      const cls = [nx && nx.e === e ? "next" : "", past ? "past" : ""].join(" ").trim();
      return `<li style="--p:${c.pastel};--k:rgb(${c.rgb});--ink:${c.ink}"${cls ? ` class="${cls}"` : ""}><i></i><b>${esc(title(e))}</b>`
        + `<span>${md(e.start)} ~ ${md(e.end)}</span>${gtext(e.grades) ? `<small>${gtext(e.grades)}</small>` : ""}${e.fixed ? '<small title="교사가 정정한 일정">✎</small>' : ""}</li>`;
    }).join("");
    const link = opts.link ? `<a class="ms-link" href="${BASE}?y=${info.year}&o=${info.office}&v=schools">학사일정 캘린더에서 보기 →</a>` : "";
    el.innerHTML = `<div class="ms-body">${ring(info, nx)}`
      + `<div class="ms-side"><span class="ms-eyebrow">우리 학교 학사일정 · ${info.year}학년도</span>`
      + `<h3>${esc(info.name)}</h3><p class="ms-where">${esc(String(m.region || info.sigungu))}</p>`
      + (rows ? `<ol class="ms-list">${rows}</ol>` : `<p class="ms-empty">이 학년도에 분류된 고사·방학 일정이 아직 없습니다.</p>`)
      + `</div></div>`
      + `<div class="ms-foot"><span class="ms-brand"><i></i>함께 자라기 커뮤니티 허브 · informatic-hub.github.io/school-calendar</span>${link}</div>`;
    return info;
  }

  window.MySchool = { KC, member, find, render, BASE };
})();
