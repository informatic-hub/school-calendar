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

  const cache = {};
  const json = (url) => (cache[url] ||= fetch(url).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }));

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
    for (const o of officesOf(m)) {
      if (!idx.years[y]?.[o]) continue;
      const d = await json(`data/${y}/${o}.json`);
      let i = d.schools.findIndex((s) => s[1] === m.school && (!sg || s[5] === sg));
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

  // 3월 1일부터 다음 해 2월 말까지 한 줄 막대에 일정을 놓는다.
  function timeline(info) {
    const y = Number(info.year);
    const a = new Date(y, 2, 1), b = new Date(y + 1, 2, 1), span = b - a;
    const pos = (s) => Math.max(0, Math.min(100, ((D(s) - a) / span) * 100));
    const months = Array.from({ length: 12 }, (_, i) => `<span style="left:${(((new Date(y, 2 + i, 1) - a) / span) * 100).toFixed(2)}%">${((2 + i) % 12) + 1}월</span>`).join("");
    const t = today(), tp = t >= a && t < b ? pos(`${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`) : null;
    const bars = info.events.filter((e) => KC[e.kind]).map((e) => {
      const l = pos(e.start), w = Math.max(0.6, pos(e.end) - l + 100 / 365);
      return `<i style="left:${l.toFixed(2)}%;width:${w.toFixed(2)}%;background:rgb(${KC[e.kind].rgb})" title="${esc(title(e))} ${md(e.start)}~${md(e.end)}"></i>`;
    }).join("");
    return `<div class="ms-tl"><div class="ms-track">${bars}${tp != null ? `<b class="ms-now" style="left:${tp.toFixed(2)}%" title="오늘"></b>` : ""}</div><div class="ms-months">${months}</div></div>`;
  }

  function nextOf(info) {
    const t = today();
    const cur = info.events.find((e) => D(e.start) <= t && t <= D(e.end));
    if (cur) return { e: cur, text: "진행 중" };
    const nx = info.events.find((e) => D(e.start) > t);
    if (nx) { const n = Math.round((D(nx.start) - t) / 86400000); return { e: nx, text: n === 0 ? "오늘" : `D-${n}` }; }
    return null;
  }

  // el에 우리 학교 일정 카드를 그린다. opts.link: 캘린더 링크를 붙일지
  async function render(el, opts = {}) {
    const m = opts.member || member();
    if (!el) return null;
    if (!m) { el.hidden = true; return null; }
    el.hidden = false;
    el.innerHTML = `<p class="ms-loading">${esc(m.school)} 학사일정을 불러오는 중입니다.</p>`;
    let info = null;
    try { info = await find(m, opts.year); } catch (e) { /* 아래에서 안내 */ }
    if (!info) {
      el.innerHTML = `<div class="ms-head"><div><span class="ms-eyebrow">우리 학교 학사일정</span><h3>${esc(m.school)}</h3></div></div>`
        + `<p class="ms-empty">아직 이 학교의 학사일정을 찾지 못했습니다. 나이스에 일정이 올라오면 매주 자동으로 반영됩니다.</p>`;
      return null;
    }
    const nx = nextOf(info);
    const chips = info.events.filter((e) => KC[e.kind]).map((e) => {
      const c = KC[e.kind];
      return `<li style="--p:${c.pastel};--k:rgb(${c.rgb});--ink:${c.ink}"${nx && nx.e === e ? ' class="next"' : ""}><b>${esc(title(e))}</b><span>${md(e.start)} ~ ${md(e.end)}</span>${gtext(e.grades) ? `<small>${gtext(e.grades)}</small>` : ""}${e.fixed ? '<small title="교사가 정정한 일정">✎ 정정</small>' : ""}</li>`;
    }).join("");
    const link = opts.link ? `<a class="ms-link" href="./?y=${info.year}&o=${info.office}&v=schools">학사일정 캘린더에서 보기 →</a>` : "";
    el.innerHTML = `<div class="ms-head"><div><span class="ms-eyebrow">우리 학교 학사일정 · ${info.year}학년도</span><h3>${esc(info.name)} <small>${esc(info.sigungu)}</small></h3></div>`
      + (nx ? `<div class="ms-next" style="--p:${KC[nx.e.kind].pastel};--ink:${KC[nx.e.kind].ink}"><span>${esc(title(nx.e))}</span><b>${nx.text}</b></div>` : "") + `</div>`
      + timeline(info)
      + (chips ? `<ul class="ms-list">${chips}</ul>` : `<p class="ms-empty">이 학년도에 분류된 고사·방학 일정이 아직 없습니다.</p>`)
      + link;
    return info;
  }

  window.MySchool = { KC, member, find, render };
})();
