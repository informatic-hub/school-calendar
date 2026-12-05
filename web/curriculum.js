// 정보 교육과정 현황. data/profiles/info.json(커뮤니티 학교의 나이스 시간표에서 만든 정보 계열 과목)을 모아
// 학년·학기별 편성 비율, 과목별 편성 시기, 학교 찾기를 탭으로 보여 준다. 고등학교는 유형(일반계=일반고+자율고, 일반고·자율고·특목고·특성화고)으로 나눠 볼 수 있다.
// 고른 학교급·유형·탭은 주소에 남는다(예: ?lv=고등학교&hs=일반고#when). 주소에 ?demo를 붙이면 예시 데이터로 그린다.
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const DEMO = new URLSearchParams(location.search).has("demo");
  const SLOTS = [["1", "1"], ["1", "2"], ["2", "1"], ["2", "2"], ["3", "1"], ["3", "2"]];   // [학년, 학기]
  const SHORT = { 서울특별시: "서울", 부산광역시: "부산", 대구광역시: "대구", 인천광역시: "인천", 전남광주통합특별시: "전남광주", 광주광역시: "광주", 전라남도: "전남",
    대전광역시: "대전", 울산광역시: "울산", 세종특별자치시: "세종", 경기도: "경기", 강원특별자치도: "강원", 충청북도: "충북", 충청남도: "충남",
    전북특별자치도: "전북", 경상북도: "경북", 경상남도: "경남", 제주특별자치도: "제주" };
  const short = (s) => SHORT[s] || s;
  const key = (n) => String(n).replace(/\s+/g, "");
  // 연한 노랑에서 민트를 지나 파랑으로 진해지는 척도(커뮤니티 학교 지도와 같다)
  const STOPS = [[255, 251, 214], [214, 240, 190], [146, 214, 196], [72, 178, 200], [38, 128, 186], [40, 84, 160]];
  const shade = (t) => {
    const x = Math.min(1, Math.max(0, t)) * (STOPS.length - 1), i = Math.min(STOPS.length - 2, Math.floor(x)), f = x - i;
    return `rgb(${STOPS[i].map((v, k) => Math.round(v + (STOPS[i + 1][k] - v) * f)).join(",")})`;
  };
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const hrs = (h) => +Number(h).toFixed(1);

  const HS = ["일반고", "자율고", "특목고", "특성화고"];   // 나이스 고등학교 구분 순서
  // 유형 버튼 하나가 고르는 학교 유형. '일반계'는 일반고와 자율고를 합친 묶음이다.
  const GROUP = { 일반계: ["일반고", "자율고"] };
  const pickHs = (v) => GROUP[v] || [v];
  const TABS = ["rate", "when", "find"];
  const url = new URLSearchParams(location.search);
  const st = { all: [], level: url.get("lv") === "중학교" ? "중학교" : "고등학교", hs: url.get("hs") || "", tab: TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "rate", q: "" };

  // 고른 조건을 주소에 남긴다(링크로 공유)
  function remember() {
    const u = new URLSearchParams(location.search);
    st.level === "중학교" ? u.set("lv", "중학교") : u.delete("lv");
    st.hs && st.level === "고등학교" ? u.set("hs", st.hs) : u.delete("hs");
    const q = u.toString().replace(/=(?=&|$)/g, "");
    history.replaceState(null, "", `${location.pathname}${q ? `?${q}` : ""}${st.tab === "rate" ? "" : `#${st.tab}`}`);
  }

  function showTab(t) {
    st.tab = t;
    $("#tabs").querySelectorAll("button").forEach((b) => { const on = b.dataset.t === t; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); b.tabIndex = on ? 0 : -1; });
    TABS.forEach((x) => { $(`#${x}`).hidden = x !== t; });
    remember();
  }

  // ---------- 집계 ----------
  // 학교 하나 → 과목 키 → { name, slots: { "학년-학기": [주당 시간, 듣는 반, 학급 수] } }
  function bySchool(s) {
    const out = {};
    for (const [sem, grades] of Object.entries(s.info || {})) for (const [g, subs] of Object.entries(grades))
      for (const [n, h, k, N] of subs) ((out[key(n)] ||= { name: n, slots: {} }).slots[`${g}-${sem}`] = [h, k, N]);
    return out;
  }
  const has = (s, g, sem) => !s.have || (s.have[sem] || []).includes(g);

  function summarize(list) {
    const subj = {};
    list.forEach((s) => {
      for (const [k, v] of Object.entries(s.subj)) {
        const x = (subj[k] ||= { names: {}, schools: [] });
        x.names[v.name] = (x.names[v.name] || 0) + 1;
        x.schools.push({ s, slots: v.slots });
      }
    });
    return Object.entries(subj).map(([k, x]) => ({
      key: k, name: Object.entries(x.names).sort((a, b) => b[1] - a[1])[0][0], schools: x.schools,
      // 같은 수면 이른 학년·학기에 편성한 과목부터
      first: Math.min(...x.schools.flatMap((y) => Object.keys(y.slots).map((k) => SLOTS.findIndex(([g, t]) => `${g}-${t}` === k)))),
    })).sort((a, b) => b.schools.length - a.schools.length || a.first - b.first || a.name.localeCompare(b.name, "ko"));
  }

  // 한 학교의 편성 시기 이름. 두 학기에 모두 있으면 반을 나눴는지 같은 반이 두 학기 듣는지 구분한다.
  function patternOf(slots) {
    const parts = [];
    for (const g of ["1", "2", "3"]) {
      const a = slots[`${g}-1`], b = slots[`${g}-2`];
      if (a && b) {
        const N = Math.max(a[2], b[2]);
        const how = a[1] + b[1] <= N * 1.1 ? "반을 나눠 한 학기씩" : a[1] >= N * 0.9 && b[1] >= N * 0.9 ? "같은 반이 두 학기" : "";
        parts.push({ g, label: `${g}학년 1·2학기`, how });
      } else if (a) parts.push({ g, label: `${g}학년 1학기` });
      else if (b) parts.push({ g, label: `${g}학년 2학기` });
    }
    const id = parts.map((p) => p.label + (p.how ? `(${p.how})` : "")).join(", ");
    return { key: id, parts, cells: SLOTS.map(([g, s]) => !!slots[`${g}-${s}`]) };
  }

  // ---------- 그리기 ----------
  function render() {
    const lv = st.all.filter((s) => s.course === st.level);
    // 고등학교 유형: 등록한 학교가 있는 유형만 버튼으로 보여 준다
    const present = st.level === "고등학교" ? HS.filter((h) => lv.some((s) => s.hs === h)) : [];
    // 묶음은 그 안의 유형이 둘 다 있을 때만 보여 준다
    const groups = Object.keys(GROUP).filter((g) => GROUP[g].every((h) => present.includes(h)));
    const kinds = [...groups, ...present];
    if (!kinds.includes(st.hs)) st.hs = "";
    const inHs = (s) => !st.hs || pickHs(st.hs).includes(s.hs);
    $("#types").hidden = kinds.length < 2;
    $("#types").innerHTML = [["", "고등학교 전체", lv.length], ...kinds.map((h) => [h, GROUP[h] ? `${h}(${GROUP[h].join("+")})` : h, lv.filter((s) => pickHs(h).includes(s.hs)).length])]
      .map(([v, l, n]) => `<button type="button" data-h="${esc(v)}" class="${v === st.hs ? "on" : ""}" aria-pressed="${v === st.hs}">${esc(l)}<small>${n}</small></button>`).join("");
    const list = lv.filter(inHs);
    const label = st.hs || st.level;
    $("#level").querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b.dataset.l === st.level); b.setAttribute("aria-pressed", b.dataset.l === st.level); });
    const year = Math.max(0, ...st.all.map((s) => s.year || 0));
    $("#basis").textContent = list.length ? `${year}학년도 시간표 · ${label} ${list.length}곳` : "";
    remember();
    const warn = list.length && list.length < 10 ? `<p class="cv-warn">${esc(label)} ${list.length}곳의 값입니다. 학교 수가 적어 한 학교만 달라도 비율이 크게 바뀝니다.</p>` : "";
    if (!list.length) {
      const msg = `<p class="cv-empty">아직 교육과정을 모은 ${st.level}가 없습니다. 커뮤니티 학교 지도에 등록하면 그 학교의 시간표에서 계산해 이곳에 반영합니다. 12월 11일까지는 보통 20분 안에, 그 뒤에는 다음 날 새벽에 반영됩니다.</p>`;
      $("#heat").innerHTML = msg; $("#patterns").innerHTML = msg;
      return renderList();
    }
    const subs = summarize(list);
    // 학기·학년마다 시간표가 있는 학교 수(비율의 분모)
    const den = SLOTS.map(([g, s]) => list.filter((x) => has(x, g, s)).length);

    // 학년·학기별 편성 비율
    const head = `<div class="h-row h-top"><span></span>${["1", "2", "3"].map((g) => `<span class="g">${g}학년</span>`).join("")}</div>`
      + `<div class="h-row h-sub"><span></span>${SLOTS.map(([, s]) => `<span>${s}학기</span>`).join("")}</div>`;
    const rows = subs.map((x) => {
      const cells = SLOTS.map(([g, s], i) => {
        const on = x.schools.filter((y) => y.slots[`${g}-${s}`]);
        const p = den[i] ? on.length / den[i] : 0;
        if (!on.length) return `<span class="c zero" title="${g}학년 ${s}학기 ${esc(x.name)}: 편성한 학교 없음">·</span>`;
        const h = on.reduce((a, y) => a + y.slots[`${g}-${s}`][0], 0) / on.length;
        const share = on.reduce((a, y) => a + y.slots[`${g}-${s}`][1] / y.slots[`${g}-${s}`][2], 0) / on.length;
        const t = 0.15 + 0.85 * p;
        return `<span class="c" style="background:${shade(t)};color:${t > 0.62 ? "#fff" : "#1f3b4d"}" title="${g}학년 ${s}학기 ${esc(x.name)}: ${den[i]}곳 중 ${on.length}곳 · 평균 주 ${hrs(h)}시간 · 그 학년 학급의 평균 ${Math.round(share * 100)}%가 듣습니다"><b>${pct(on.length, den[i])}%</b><small>${on.length}곳</small></span>`;
      }).join("");
      return `<div class="h-row"><span class="n"><b>${esc(x.name)}</b><small>${list.length}곳 중 ${x.schools.length}곳</small></span>${cells}</div>`;
    }).join("");
    $("#heat").innerHTML = `${warn}<div class="h-grid">${head}${rows}</div>`
      + `<p class="h-note" id="hnote" aria-live="polite"></p>`
      + `<div class="cv-scale"><span>적음</span><i style="background:linear-gradient(90deg,${[0.15, 0.4, 0.6, 0.8, 1].map(shade).join(",")})"></i><span>많음</span></div>`;

    // 과목별 편성 시기
    $("#patterns").innerHTML = warn + subs.map((x) => {
      const groups = {};
      for (const y of x.schools) { const p = patternOf(y.slots); (groups[p.key] ||= { p, n: 0, names: [] }).n++; groups[p.key].names.push(y.s.name); }
      const sorted = Object.values(groups).sort((a, b) => b.n - a.n);
      const none = list.length - x.schools.length;
      const line = (cells, label, n, names, cls = "") => `<li class="${cls}" title="${esc(names.slice(0, 12).join(", "))}${names.length > 12 ? ` 외 ${names.length - 12}곳` : ""}">`
        + `<span class="glyph">${cells.map((on, i) => `<i class="${on ? "on" : ""}${i % 2 ? " s2" : ""}"></i>`).join("")}</span>`
        + `<span class="lb">${label}</span><span class="bar"><em style="width:${pct(n, list.length)}%"></em></span><span class="v"><b>${pct(n, list.length)}%</b> ${n}곳</span></li>`;
      return `<article class="pat"><h3>${esc(x.name)} <small>${list.length}곳 중 ${x.schools.length}곳 편성</small></h3><ul>`
        + sorted.map((gr) => line(gr.p.cells, gr.p.parts.map((q) => esc(q.label) + (q.how ? `<small>${esc(q.how)}</small>` : "")).join(" · "), gr.n, gr.names)).join("")
        + (none ? line(SLOTS.map(() => false), "편성하지 않음", none, list.filter((s) => !x.schools.some((y) => y.s === s)).map((s) => s.name), "none") : "")
        + `</ul></article>`;
    }).join("");
    renderList();
  }

  // 학교 찾기: 이름이나 지역으로 고르고, 누르면 학교 정보 창이 열린다
  function renderList() {
    const q = key(st.q);
    const found = st.all.filter((s) => !q || key(`${s.name}${s.sido}${short(s.sido)}${s.sigungu}`).includes(q))
      .sort((a, b) => (a.course === st.level ? 0 : 1) - (b.course === st.level ? 0 : 1) || a.name.localeCompare(b.name, "ko"));
    $("#list").innerHTML = found.length ? found.slice(0, 60).map((s) => {
      const chips = Object.values(s.subj).map((v) => {
        const p = patternOf(v.slots);
        return `<span class="chip"><b>${esc(v.name)}</b> ${esc(p.parts.map((x) => x.label).join(", "))}</span>`;
      }).join("") || `<span class="chip none">정보 계열 과목 없음</span>`;
      return `<li><button type="button" data-code="${esc(s.code)}"><span class="nm"><b>${esc(s.name)}</b><small>${esc(short(s.sido))} ${esc(s.sigungu)}</small></span><span class="chips">${chips}</span></button></li>`;
    }).join("") + (found.length > 60 ? `<li class="more">${found.length - 60}곳 더 있습니다. 이름을 더 입력해 주세요.</li>` : "")
      : `<li class="more">${st.all.length ? "찾는 학교가 없습니다." : "아직 등록한 학교가 없습니다."}</li>`;
  }

  // ---------- 예시 데이터 ----------
  function demoData() {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const pick = (arr) => { let r = rnd() * arr.reduce((a, x) => a + x[0], 0); for (const x of arr) { if ((r -= x[0]) < 0) return x[1]; } return arr[arr.length - 1][1]; };
    const SIDO = Object.keys(SHORT).filter((s) => !["광주광역시", "전라남도"].includes(s));
    const out = [];
    const add = (course, n, plans) => {
      for (let i = 0; i < n; i++) {
        const N = { 1: 6 + Math.floor(rnd() * 5), 2: 6 + Math.floor(rnd() * 5), 3: 6 + Math.floor(rnd() * 5) };
        const info = {};
        for (const [name, plan] of plans) {
          const slots = pick(plan);
          for (const [g, sem, part] of slots) {
            const k = part === "half" ? Math.ceil(N[g] / 2) : part === "some" ? 1 + Math.floor(rnd() * 3) : N[g];
            ((info[sem] ||= {})[g] ||= []).push([name, course === "중학교" ? 2 : name === "정보" ? 4 : 3, k, N[g]]);
          }
        }
        const sido = SIDO[Math.floor(rnd() * SIDO.length)];
        const hs = course === "중학교" ? "" : pick([[70, "일반고"], [12, "자율고"], [8, "특목고"], [10, "특성화고"]]);
        out.push({ code: `demo${course[0]}${i}`, name: `예시${course === "중학교" ? "중" : "고"} ${i + 1}`, sido, sigungu: "예시구", course, hs, year: 2026,
          classes: N, info, have: { 1: ["1", "2", "3"], 2: ["1", "2", "3"] } });
      }
    };
    add("고등학교", 64, [
      ["정보", [[34, [["1", "1", "half"], ["1", "2", "half"]]], [16, [["1", "1", "all"]]], [11, [["1", "2", "all"]]], [9, [["2", "1", "all"]]], [7, [["1", "1", "all"], ["1", "2", "all"]]], [8, []]]],
      ["인공지능 기초", [[22, [["2", "1", "some"]]], [12, [["2", "2", "some"]]], [9, [["2", "1", "some"], ["2", "2", "some"]]], [7, [["3", "1", "some"]]], [40, []]]],
      ["데이터 과학", [[14, [["2", "2", "some"]]], [10, [["3", "1", "some"]]], [6, [["2", "1", "some"]]], [60, []]]],
      ["프로그래밍", [[6, [["3", "1", "some"]]], [4, [["2", "2", "some"]]], [80, []]]],
    ]);
    add("중학교", 38, [
      ["정보", [[28, [["1", "1", "all"], ["1", "2", "all"]]], [18, [["2", "1", "all"]]], [14, [["3", "2", "all"]]], [12, [["1", "2", "all"]]], [10, [["2", "1", "all"], ["2", "2", "all"]]], [8, [["3", "1", "all"]]]]],
    ]);
    return out;
  }

  // ---------- 시작 ----------
  $("#level").addEventListener("click", (e) => { const b = e.target.closest("button[data-l]"); if (b) { st.level = b.dataset.l; render(); } });
  $("#types").addEventListener("click", (e) => { const b = e.target.closest("button[data-h]"); if (b) { st.hs = b.dataset.h; render(); } });
  $("#tabs").addEventListener("click", (e) => { const b = e.target.closest("button[data-t]"); if (b) showTab(b.dataset.t); });
  // 탭 사이를 화살표 키로 옮긴다
  $("#tabs").addEventListener("keydown", (e) => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return;
    const t = TABS[(TABS.indexOf(st.tab) + d + TABS.length) % TABS.length];
    showTab(t); $(`#tab-${t}`).focus(); e.preventDefault();
  });
  window.addEventListener("hashchange", () => { const t = location.hash.slice(1); if (TABS.includes(t)) showTab(t); });
  // 칸을 누르면(휴대폰) 마우스를 올렸을 때 보이는 설명을 표 아래에 적는다
  $("#heat").addEventListener("click", (e) => {
    const c = e.target.closest(".c"); if (!c) return;
    $("#heat").querySelectorAll(".c.pick").forEach((x) => x.classList.remove("pick"));
    c.classList.add("pick"); $("#hnote").textContent = c.title;
  });
  $("#q").addEventListener("input", (e) => { st.q = e.target.value; renderList(); });
  $("#list").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-code]"); if (!b) return;
    const s = st.all.find((x) => x.code === b.dataset.code);
    if (s && DEMO) { alert("예시 학교입니다. 실제 학교는 이 목록에서 누르면 교육과정 창이 열립니다."); return; }
    if (s) window.SchoolCard.open({ code: s.code, name: s.name, region: `${s.sido} ${s.sigungu}` });
  });

  (async () => {
    $("#demo").hidden = !DEMO;
    let data = [];
    if (DEMO) data = demoData();
    else { try { data = await (await fetch("data/profiles/info.json", { cache: "no-cache" })).json(); } catch (e) { data = []; } }
    st.all = data.map((s) => ({ ...s, subj: bySchool(s) }));
    const hi = st.all.filter((s) => s.course === "고등학교").length, mi = st.all.filter((s) => s.course === "중학교").length;
    if (!hi && mi) st.level = "중학교";
    showTab(st.tab);
    const upd = st.all.map((s) => s.updated).filter(Boolean).sort().pop();
    $("#kpis").innerHTML = `<span><b>${st.all.length}</b>곳 커뮤니티 학교</span><span><b>${hi}</b>곳 고등학교</span><span><b>${mi}</b>곳 중학교</span>`
      + (upd ? `<span class="u">${upd} 갱신</span>` : "");
    render();
  })();
})();
