// 커뮤니티 학교 정보 창. 정보 교육과정을 중심으로 보여 준다.
// data/profiles/<학교 코드>.json(나이스 학교기본정보·학급정보·시간표에서 만든 값)을 읽는다.
// 홈(/), 교육과정 현황(curriculum.js), 커뮤니티 학교 지도(members.js)가 함께 사용한다.
(function () {
  const BASE = document.currentScript ? new URL(".", document.currentScript.src).href : "";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ALIAS = { "광주광역시": "전남광주통합특별시", "전라남도": "전남광주통합특별시", "강원도": "강원특별자치도", "전라북도": "전북특별자치도" };
  const cache = {};
  const json = (url) => (cache[url] ||= fetch(BASE + url).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }));
  // 정보 계열 과목: 이름에 include 낱말이 있고 exclude 낱말이 없는 과목. 낱말은 corrections/subjects.csv에서 만든 data/info-rule.json에 있다.
  let RULE = { include: ["정보"], exclude: [] };
  const isInfo = (n) => RULE.include.some((w) => n.includes(w)) && !RULE.exclude.some((w) => n.includes(w));
  const md = (s) => { const [, m, d] = s.split("-"); return `${Number(m)}.${Number(d)}`; };
  const hrs = (h) => +Number(h).toFixed(1);

  let box = null, last = null;
  function shell() {
    if (box) return box;
    box = document.createElement("div");
    box.className = "sc-wrap";
    box.hidden = true;
    box.innerHTML = `<div class="sc-dim"></div><article class="sc-panel" role="dialog" aria-modal="true" aria-label="학교 정보"><button class="sc-x" type="button" aria-label="닫기">✕</button><div class="sc-body"></div></article>`;
    document.body.appendChild(box);
    box.querySelector(".sc-dim").onclick = close;
    box.querySelector(".sc-x").onclick = close;
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !box.hidden) close(); });
    return box;
  }
  function close() { if (box) { box.hidden = true; document.body.classList.remove("sc-lock"); if (last) last.focus?.(); } }

  async function codeOf(q) {
    if (q.code) return q.code;
    const idx = await json("data/profiles/index.json").catch(() => []);
    const [s, ...rest] = String(q.region || "").split(" ");
    const sido = ALIAS[s] || s, sg = rest.join(" ");
    const hit = idx.find((x) => x.name === q.name && (ALIAS[x.sido] || x.sido) === sido && (!sg || x.sigungu === sg))
      || idx.find((x) => x.name === q.name);
    if (hit) return hit.code;
    // 목록에 아직 없으면 학사일정 데이터에서 학교 코드를 찾는다
    try { const f = await window.MySchool?.find({ school: q.name, region: q.region }); return f?.code || null; } catch (e) { return null; }
  }

  function classesHtml(p) {
    const gs = Object.keys(p.classes || {}).sort();
    if (!gs.length) return `<p class="sc-muted">나이스에 올해 학급 정보가 아직 없습니다.</p>`;
    const total = gs.reduce((a, g) => a + p.classes[g], 0);
    const depts = Object.keys(p.depts || {}).filter((d) => d !== "일반학과");
    return `<div class="sc-cls"><div class="sc-big"><b>${total}</b><span>학급</span></div><ul>`
      + gs.map((g) => `<li><span>${g}학년</span><b>${p.classes[g]}</b></li>`).join("") + `</ul></div>`
      + (depts.length ? `<p class="sc-muted">학과: ${depts.map((d) => `${esc(d)} ${p.depts[d]}학급`).join(", ")}</p>` : "");
  }

  // 학년 × 학기 표. 칸마다 정보 계열 과목, 주당 시간, 듣는 반 수
  function infoHtml(p) {
    const sems = Object.keys(p.curriculum || {}).sort();
    if (!sems.length) return `<p class="sc-wait">나이스에 올해 시간표가 아직 올라오지 않았습니다.</p>`;
    const grades = [...new Set(sems.flatMap((s) => Object.keys(p.curriculum[s].grades)))].sort();
    const any = sems.some((s) => Object.values(p.curriculum[s].grades).some((x) => x.subjects.some(([n]) => isInfo(n))));
    const head = `<div class="sc-ig-row sc-ig-head"><span></span>${sems.map((s) => { const [a, b] = p.curriculum[s].week.split("~"); return `<span>${s}학기 <small>${md(a)}~${md(b)} 기준</small></span>`; }).join("")}</div>`;
    const rows = grades.map((g) => `<div class="sc-ig-row"><span class="sc-gr">${g}학년</span>` + sems.map((s) => {
      const x = p.curriculum[s].grades[g];
      if (!x) return `<div class="sc-cell" data-sem="${s}학기"><span class="sc-none">시간표 없음</span></div>`;
      const subs = x.subjects.filter(([n]) => isInfo(n));
      if (!subs.length) return `<div class="sc-cell" data-sem="${s}학기"><span class="sc-none">정보 계열 과목 없음</span></div>`;
      return `<div class="sc-cell" data-sem="${s}학기">` + subs.map(([n, h, k]) => `<div class="sc-sub"><b>${esc(n)}</b><span>주 ${hrs(h)}시간</span>`
        + `<span class="sc-of"><i><em style="width:${Math.round((k / x.classes) * 100)}%"></em></i>${k < x.classes ? `${x.classes}반 중 ${k}반` : `모든 반(${x.classes}반)`}</span></div>`).join("") + `</div>`;
    }).join("") + `</div>`).join("");
    return `<div class="sc-ig" style="--n:${sems.length}">${head}${rows}</div>`
      + (any ? "" : `<p class="sc-muted">기준 주의 시간표에서 정보 계열 과목을 찾지 못했습니다. 다른 학년도나 학기에 편성되어 있을 수 있습니다.</p>`)
      + `<p class="sc-muted">${p.year}학년도 나이스 시간표에서 학기별로 휴일과 학교 행사가 없는 한 주의 시간표를 기준으로 계산했습니다. 주당 시간은 그 과목을 듣는 반의 평균입니다. 여러 반 학생이 섞여 듣는 선택 과목은 반 수가 실제와 다를 수 있습니다.</p>`;
  }

  async function open(q) {
    last = document.activeElement;
    const el = shell();
    const body = el.querySelector(".sc-body");
    el.hidden = false; document.body.classList.add("sc-lock");
    body.innerHTML = `<p class="sc-muted">학교 정보를 불러오는 중입니다.</p>`;
    el.querySelector(".sc-x").focus();
    if (String(q.region || "").split(" ")[0] === "해외") {
      body.innerHTML = `<header class="sc-head"><span class="sc-eyebrow">커뮤니티 학교 · 해외</span><h2>${esc(q.name || "")}</h2><p class="sc-addr">${esc(String(q.region).split(" ").slice(1).join(" "))}</p></header>`
        + `<p class="sc-wait">해외 학교는 나이스에 학급과 시간표 정보가 없어 정보 교육과정을 보여 드리지 못합니다. 함께해 주셔서 고맙습니다.</p>`;
      return;
    }
    let p = null, code = null;
    try { code = await codeOf(q); if (code) [p, RULE] = await Promise.all([json(`data/profiles/${code}.json`), json("data/info-rule.json").catch(() => RULE)]); } catch (e) { /* 아래에서 안내 */ }
    if (!p) {
      body.innerHTML = `<header class="sc-head"><span class="sc-eyebrow">커뮤니티 학교</span><h2>${esc(q.name || "")}</h2><p class="sc-addr">${esc(q.region || "")}</p></header>`
        + `<p class="sc-wait">이 학교의 학급 수와 정보 교육과정을 준비하고 있습니다. 커뮤니티 학교 정보는 나이스에서 매일 새벽에 새로 받고, 12월 11일까지는 새로 등록한 학교를 10분마다 받습니다.</p>`;
      return;
    }
    const i = p.info || {}, tags = [i.found, i.coedu, i.type, i.track].filter(Boolean);
    const [s0, ...sg] = String(q.region || "").split(" ");
    body.innerHTML = `<header class="sc-head"><span class="sc-eyebrow">커뮤니티 학교 · ${p.year}학년도</span><h2>${esc(p.name)}</h2>`
      + `<div class="sc-tags">${tags.map((t) => `<span>${esc(t)}</span>`).join("")}</div></header>`
      + `<h3>정보 교육과정</h3>${infoHtml(p)}`
      + `<h3>학급 수</h3>${classesHtml(p)}`
      + `<div class="sc-foot"><p class="sc-addr">${esc(i.address || [s0, ...sg].join(" "))}${i.homepage ? ` · <a href="${esc(/^https?:/.test(i.homepage) ? i.homepage : "http://" + i.homepage)}" target="_blank" rel="noopener">학교 홈페이지</a>` : ""}</p></div>`
      + `<p class="sc-src">출처: 나이스 교육정보 개방 포털(학교기본정보, 학급정보, 시간표) · ${esc(p.updated)} 갱신</p>`;
  }

  window.SchoolCard = { open, close };
})();
