// 회원 학교 정보 창. data/profiles/<학교 코드>.json(나이스 학교기본정보·학급정보·시간표에서 만든 값)을 보여 준다.
// 학사일정 캘린더(app.js)와 회원 학교 지도(members.js)가 함께 사용한다.
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ALIAS = { "광주광역시": "전남광주통합특별시", "전라남도": "전남광주통합특별시", "강원도": "강원특별자치도", "전라북도": "전북특별자치도" };
  const GRADE_RGB = ["150,124,230", "64,188,168", "92,164,232", "234,124,150", "238,172,92", "150,124,230"];
  const cache = {};
  const json = (url) => (cache[url] ||= fetch(url).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }));
  const ymd = (s) => { const [y, m, d] = s.split("-"); return `${Number(m)}.${Number(d)}`; };

  let box = null;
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
  function close() { if (box) { box.hidden = true; document.body.classList.remove("sc-lock"); } }

  async function codeOf(q) {
    if (q.code) return q.code;
    const idx = await json("data/profiles/index.json").catch(() => []);
    const [s, ...rest] = String(q.region || "").split(" ");
    const sido = ALIAS[s] || s, sg = rest.join(" ");
    const hit = idx.find((x) => x.name === q.name && (ALIAS[x.sido] || x.sido) === sido && (!sg || x.sigungu === sg))
      || idx.find((x) => x.name === q.name);
    return hit?.code || null;
  }

  function classesHtml(p) {
    const gs = Object.keys(p.classes).sort();
    if (!gs.length) return `<p class="sc-muted">나이스에 올해 학급 정보가 아직 없습니다.</p>`;
    const total = gs.reduce((a, g) => a + p.classes[g], 0), max = Math.max(...gs.map((g) => p.classes[g]));
    const depts = Object.keys(p.depts || {}).filter((d) => d !== "일반학과");
    return `<div class="sc-classes"><div class="sc-big"><b>${total}</b><span>학급</span></div><div class="sc-gbars">`
      + gs.map((g, i) => `<div><span>${g}학년</span><i><em style="width:${(p.classes[g] / max) * 100}%;background:rgb(${GRADE_RGB[i]})"></em></i><b>${p.classes[g]}</b></div>`).join("")
      + `</div></div>` + (depts.length ? `<p class="sc-muted">학과: ${depts.map((d) => `${esc(d)} ${p.depts[d]}학급`).join(", ")}</p>` : "");
  }

  function curriculumHtml(p, sem) {
    const sems = Object.keys(p.curriculum || {}).sort();
    if (!sems.length) return `<p class="sc-muted">나이스에 시간표가 아직 올라오지 않았습니다.</p>`;
    sem = sems.includes(sem) ? sem : sems[sems.length - 1];
    const c = p.curriculum[sem];
    const [a, b] = c.week.split("~");
    const tabs = sems.length > 1 ? `<div class="sc-tabs">` + sems.map((s) => `<button type="button" data-sem="${s}" class="${s === sem ? "on" : ""}">${s}학기</button>`).join("") + `</div>` : "";
    const gs = Object.keys(c.grades).sort();
    const cols = gs.map((g, i) => {
      const x = c.grades[g], rgb = GRADE_RGB[i];
      const max = Math.max(1, ...x.subjects.map((t) => t[1]));
      return `<section class="sc-grade" style="--g:${rgb}"><h4>${g}학년 <small>${x.classes}학급 · 주 ${x.periods}시간</small></h4><ol>`
        + x.subjects.map(([name, h, n]) => `<li${/자율|자치|동아리|봉사|진로활동/.test(name) ? ' class="cca"' : ""}><span class="nm">${esc(name)}</span><i><em style="width:${(h / max) * 100}%"></em></i><b>${h}</b>${n < x.classes ? `<small>${n}/${x.classes}반</small>` : ""}</li>`).join("")
        + `</ol></section>`;
    }).join("");
    return tabs + `<p class="sc-muted">${p.year}학년도 ${sem}학기 나이스 시간표 ${ymd(a)}~${ymd(b)} 한 주를 기준으로 계산했습니다. 숫자는 그 과목을 듣는 반의 주당 시간(반마다 다르면 평균)이고, 일부 반만 듣는 선택 과목은 반 수를 함께 적었습니다. 창의적 체험활동은 아래쪽에 흐리게 표시합니다.</p><div class="sc-grades">${cols}</div>`;
  }

  async function open(q) {
    const el = shell();
    const body = el.querySelector(".sc-body");
    el.hidden = false; document.body.classList.add("sc-lock");
    body.innerHTML = `<p class="sc-muted">학교 정보를 불러오는 중입니다.</p>`;
    let p = null;
    try { const code = await codeOf(q); if (code) p = await json(`data/profiles/${code}.json`); } catch (e) { /* 아래에서 안내 */ }
    if (!p) {
      body.innerHTML = `<header class="sc-head"><span class="sc-eyebrow">회원 학교</span><h2>${esc(q.name || "")}</h2><p class="sc-addr">${esc(q.region || "")}</p></header>`
        + `<p class="sc-wait">이 학교의 학급·교육과정 정보를 준비하고 있습니다. 회원 학교 정보는 3시간마다 나이스에서 새로 받습니다.</p><div class="sc-sched"></div>`;
      if (window.MySchool && q.name) window.MySchool.render(body.querySelector(".sc-sched"), { member: { school: q.name, region: q.region }, link: true });
      return;
    }
    const i = p.info, tags = [i.found, i.coedu, i.type, i.track].filter(Boolean);
    const region = q.region || `${p.office}`;
    body.innerHTML = `<header class="sc-head"><span class="sc-eyebrow">회원 학교 · ${p.year}학년도</span><h2>${esc(p.name)}</h2>`
      + `<div class="sc-tags">${tags.map((t) => `<span>${esc(t)}</span>`).join("")}</div>`
      + `<p class="sc-addr">${esc(i.address)}${i.homepage ? ` · <a href="${esc(/^https?:/.test(i.homepage) ? i.homepage : "http://" + i.homepage)}" target="_blank" rel="noopener">홈페이지</a>` : ""}</p></header>`
      + `<h3>학년별 학급 수</h3>${classesHtml(p)}`
      + `<h3>학사일정</h3><div class="sc-sched"></div>`
      + `<h3>학년별 교육과정 편성</h3><div class="sc-cur">${curriculumHtml(p)}</div>`
      + `<p class="sc-src">출처: 나이스 교육정보 개방 포털(학교기본정보, 학급정보, 시간표, 학사일정) · ${esc(p.updated)} 갱신</p>`;
    const cur = body.querySelector(".sc-cur");
    cur.onclick = (e) => { const s = e.target.dataset.sem; if (s) cur.innerHTML = curriculumHtml(p, s); };
    if (window.MySchool) window.MySchool.render(body.querySelector(".sc-sched"), { member: { school: p.name, region: q.region || "" }, year: String(p.year), link: true, code: p.code, office: p.office });
  }

  window.SchoolCard = { open, close };
})();
