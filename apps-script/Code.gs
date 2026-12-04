/******************** 회원 학교 등록 백엔드 (Google Apps Script) ********************
 * 함께 자라기 커뮤니티 허브 · 학사일정 캘린더의 '회원 학교 지도'가 사용한다.
 *
 * 저장: 이 스크립트가 붙은 구글 시트의 'members' 탭(관리자만 볼 수 있음).
 * 공개: doGet은 집계만 돌려준다. 이름은 받지 않고, 학교별 인원수와
 *       시도별 통계(3명 이상인 시도만)만 내보낸다. 등록 번호와 연도 원자료는 내보내지 않는다.
 *
 * 모임 코드: 등록·수정·학교 옮기기·삭제·불러오기에는 모임 코드가 필요하다.
 *   스크립트 속성 JOIN_CODE에 넣거나, 저장소에 올리지 않는 Secret.gs에
 *   const JOIN_CODE_DEFAULT = '...'; 로 둔다(스크립트 속성이 우선).
 *
 * 배포: 배포 → 새 배포 → 웹 앱(실행: 나, 액세스: 모든 사용자).
 *       받은 /exec 주소를 web/config.js의 REGISTER_API에 넣는다.
 *********************************************************************************/

const SHEET = 'members';
// 2번 열은 등록 번호(0부터, 화면에는 네 자리 0001로 표시). 번호가 곧 자기 등록을 고칠 때 쓰는 코드다.
const HEAD = ['시각', '번호', '학교', '지역', '학교급', '위도', '경도', '시도', '임용연도', '전입연도', '이전 학교 기록', '시도 순서', '학교급 순서', '처음 등록', '가입 시도', '가입 학교급'];
const MIN_CELL = 3;   // 이보다 적은 시도는 연수 통계를 숨긴다
const NEW_YEARS = 1;  // 신규: 교직 1년차
const LOW_YEARS = 3;  // 저경력: 교직 3년차 이하

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET);
  if (!sh) {
    sh = ss.insertSheet(SHEET);
    sh.appendRow(HEAD);
    sh.setFrozenRows(1);
  } else if (sh.getLastColumn() < HEAD.length || sh.getRange(1, 2).getValue() !== HEAD[1]) {
    sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]);   // 열이 늘거나 바뀌면 머리글만 다시 쓴다
  }
  return sh;
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// 학년도: 3월에 시작한다. 교직 연차와 근무 연수는 학년도로 센다.
function schoolYear_() {
  const now = new Date();
  const y = Number(Utilities.formatDate(now, 'Asia/Seoul', 'yyyy'));
  const m = Number(Utilities.formatDate(now, 'Asia/Seoul', 'M'));
  return m >= 3 ? y : y - 1;
}

function joinCode_() {
  const p = PropertiesService.getScriptProperties().getProperty('JOIN_CODE');
  if (p) return p;
  return typeof JOIN_CODE_DEFAULT !== 'undefined' ? JOIN_CODE_DEFAULT : '';
}

function rows_(sh) {
  const n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, 1, n, HEAD.length).getValues() : [];
}

// 학교 이름 비교: 띄어쓰기를 무시하고 '당곡고'와 '당곡고등학교'를 같게 본다.
const schoolKey_ = (s) => String(s || '').replace(/\s+/g, '').replace(/고등학교$/, '고').replace(/중학교$/, '중');
const pad4_ = (n) => ('000' + n).slice(-4);
const noOf_ = (r) => (r[1] === '' || r[1] === null ? -1 : Number(r[1]));
const day_ = (v) => (v instanceof Date ? Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd') : '');

// 0번은 운영자 자리다. 운영자 링크(#founder)로 들어온 등록만 0번을 받고, 나머지는 1번부터 받는다.
// 지운 번호는 다시 쓰지 않는다(LAST_NO에 마지막으로 준 번호를 둔다).
function nextNo_(all) {
  const p = PropertiesService.getScriptProperties().getProperty('LAST_NO');
  return Math.max(0, Number(p || 0), ...all.map(noOf_)) + 1;
}
// 번호 체계 정리(한 번만): 시험 등록으로 남은 번호·순서 기록을 시트가 비어 있을 때 지운다.
function migrate_(all) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('NUMBERING_V4')) return;
  if (!all.some((r) => r[2])) {
    Object.keys(props.getProperties()).forEach((k) => { if (k === 'LAST_NO' || /^(SIDO|KIND)_N:/.test(k)) props.deleteProperty(k); });
  }
  props.setProperty('NUMBERING_V4', '1');
}
// 운영자 번호 바로잡기(한 번만): 운영자가 운영자 링크 없이 등록해 1번을 받은 경우를 0번으로 옮긴다.
// 등록이 그 한 건뿐일 때만 바꾸고, 지역·학교급 순서와 마지막 번호도 되돌린다.
function fixFounder_(sh, all) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('FOUNDER_V1')) return;
  const live = all.filter((r) => r[2]);
  const at = all.findIndex((r) => noOf_(r) === 1);
  if (live.length === 1 && at >= 0 && !all.some((r) => noOf_(r) === 0) && schoolKey_(all[at][2]) === '당곡고') {
    const r = all[at];
    r[1] = 0; r[11] = 0; r[12] = 0;
    sh.getRange(at + 2, 1, 1, r.length).setValues([r]);
    props.deleteProperty('LAST_NO');
    [['SIDO_N:', r[14] || r[7]], ['KIND_N:', r[15] || r[4]]].forEach(([k, v]) => {
      const n = Number(props.getProperty(k + v) || 0) - 1;
      if (n > 0) props.setProperty(k + v, String(n)); else props.deleteProperty(k + v);
    });
    SpreadsheetApp.flush();
  }
  props.setProperty('FOUNDER_V1', '1');
}
// 지역·학교급 등록 순서. 탈퇴나 전근이 있어도 줄지 않는 누적 카운터다.
function bump_(key) {
  const props = PropertiesService.getScriptProperties();
  const n = Number(props.getProperty(key) || 0) + 1;
  props.setProperty(key, String(n));
  return n;
}

function record_(r) {
  return {
    no: pad4_(noOf_(r)), school: r[2], region: r[3], kind: r[4], lat: Number(r[5]), lng: Number(r[6]), sido: r[7],
    hire: Number(r[8]), move: Number(r[9]), history: String(r[10] || ''),
    sidoRank: Number(r[11]) || 0, kindRank: Number(r[12]) || 0, joined: day_(r[13]) || day_(r[0]),
    joinSido: r[14] || r[7], joinKind: r[15] || r[4],
  };
}

// 등록·수정·학교 옮기기·삭제·불러오기·찾기 (POST, 본문은 JSON 문자열)
const ACTIONS = ['save', 'move', 'load', 'delete', 'find'];
const RATE_PER_MIN = 300;   // 단체방 안내 직후 몰려도 정상 회원이 막히지 않을 정도

function doPost(e) {
  let d;
  try { d = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: '요청 형식이 올바르지 않습니다.' }); }
  const code = joinCode_();
  // 모임 코드 설정이 비어 있으면 등록을 받지 않는다(설정 누락으로 열리지 않게).
  if (!code || String(d.code || '').trim() !== code) return out_({ ok: false, error: '모임 코드가 맞지 않습니다.' });
  if (ACTIONS.indexOf(d.action) < 0) return out_({ ok: false, error: '알 수 없는 요청입니다.' });

  const cache = CacheService.getScriptCache();   // 분 단위 전체 요청 한도
  const key = 'hits:' + Math.floor(Date.now() / 60000);
  const hits = Number(cache.get(key) || 0);
  if (hits >= RATE_PER_MIN) return out_({ ok: false, error: '요청이 몰렸습니다. 잠시 뒤에 다시 시도해 주세요.' });
  cache.put(key, String(hits + 1), 120);

  let kick = false;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return out_({ ok: false, error: '등록 요청이 몰렸습니다. 잠시 뒤에 다시 시도해 주세요.' });
  try {
    const sh = sheet_();
    const all = rows_(sh);
    migrate_(all);
    fixFounder_(sh, all);

    // 내 번호 찾기: 모임 코드를 아는 회원은 서로 믿고 학교별 등록을 고를 수 있다.
    // 이름은 없으므로 임용연도·전입연도·등록일로 자기 등록을 알아본다.
    if (d.action === 'find') {
      const fs = String(d.school || ''), fr = String(d.region || '');
      const list = all.filter((r) => r[2] === fs && r[3] === fr && noOf_(r) >= 0).map((r) => ({
        no: pad4_(noOf_(r)), hire: Number(r[8]), move: Number(r[9]), at: day_(r[13]) || day_(r[0]),
      }));
      return out_({ ok: true, list: list });
    }

    // 번호: 네 자리 숫자. 없으면 새 등록이다(save만 허용).
    const raw = String(d.no === undefined || d.no === null ? '' : d.no).trim();
    if (raw && !/^\d{1,4}$/.test(raw)) return out_({ ok: false, error: '등록 번호는 네 자리 숫자입니다.' });
    const no = raw ? Number(raw) : -1;
    let at = -1;
    if (no >= 0) for (let i = 0; i < all.length; i++) if (noOf_(all[i]) === no) { at = i; break; }
    if (no >= 0 && at < 0) return out_({ ok: false, error: '등록 번호와 학교 이름이 맞지 않습니다.' });
    // 번호로 불러오기·고치기·옮기기·지우기는 등록된 학교 이름(owner)까지 맞아야 한다.
    // 카드에 번호가 보여도 학교를 모르는 사람은 고칠 수 없게 한다.
    if (at >= 0 && (!d.owner || schoolKey_(d.owner) !== schoolKey_(all[at][2]))) return out_({ ok: false, error: '등록 번호와 학교 이름이 맞지 않습니다.' });

    if (d.action === 'load') {
      if (at < 0) return out_({ ok: false, error: '등록 번호를 입력해 주세요.' });
      return out_({ ok: true, record: record_(all[at]) });
    }
    if (d.action === 'delete') {
      if (at < 0) return out_({ ok: false, error: '등록 번호를 입력해 주세요.' });
      sh.deleteRow(at + 2);
      return out_({ ok: true, deleted: true });
    }

    const y = schoolYear_();
    const hire = Number(d.hire), move = Number(d.move);
    const school = String(d.school || '').slice(0, 60), region = String(d.region || '').slice(0, 40);
    const kind = ['중', '고'].indexOf(d.kind) >= 0 ? d.kind : '';
    const lat = Number(d.lat), lng = Number(d.lng);
    if (!school || !region || !kind) return out_({ ok: false, error: '학교를 목록에서 골라 주세요.' });
    // 시트가 수식으로 해석하지 않게 =, +, -, @ 로 시작하는 학교·지역은 받지 않는다.
    if ([school, region].some((v) => /^[=+\-@]/.test(v.trim()))) return out_({ ok: false, error: '학교 정보가 올바르지 않습니다.' });
    if (!Number.isInteger(hire) || !Number.isInteger(move)) return out_({ ok: false, error: '연도를 확인해 주세요.' });
    // 해외 학교(재외 한국학교 등)는 지역을 '해외 나라 도시'로 받고 위치는 0으로 둔다(지도에는 '해외'로 모아 보여 준다).
    const abroad = region.split(' ')[0] === '해외';
    if (abroad ? !(lat === 0 && lng === 0 && region.split(' ').length >= 2) : !(lat > 32 && lat < 39.5 && lng > 124 && lng < 132)) return out_({ ok: false, error: '학교 위치가 올바르지 않습니다.' });
    if (!(hire >= 1970 && hire <= y)) return out_({ ok: false, error: '임용연도를 확인해 주세요.' });
    if (!(move >= hire && move <= y)) return out_({ ok: false, error: '전입연도는 임용연도와 올해 사이여야 합니다.' });

    const sido = region.split(' ')[0];
    const now = new Date();
    let row;
    if (at >= 0) {
      const old = all[at];
      let history = String(old[10] || '');
      if (d.action === 'move') {
        if (old[2] === school && old[3] === region) return out_({ ok: false, error: '지금 등록된 학교와 같습니다.' });
        // 이전 학교 기록: 학교|지역|전입연도|떠난 학년도 를 ; 로 이어 붙인다
        history = ((history ? history + ';' : '') + [old[2], old[3], old[9], move].join('|')).slice(-500);
      }
      // 번호와 처음 등록할 때의 순서는 그대로 둔다
      row = [now, no, school, region, kind, lat, lng, sido, hire, move, history, old[11], old[12], old[13] || old[0], old[14] || old[7], old[15] || old[4]];
      sh.getRange(at + 2, 1, 1, HEAD.length).setValues([row]);
    } else {
      if (d.action === 'move') return out_({ ok: false, error: '먼저 등록해 주세요.' });
      const zero = d.founder === true && !all.some((r) => noOf_(r) === 0);
      const n = zero ? 0 : nextNo_(all);
      if (n > 9999) return out_({ ok: false, error: '등록 번호가 모두 발급되었습니다. 운영자에게 알려 주세요.' });
      // 지역·학교급 순서는 운영자(0번)를 빼고 센다. 운영자 자신은 0으로 둔다.
      const sidoRank = n === 0 ? 0 : bump_('SIDO_N:' + sido);
      const kindRank = n === 0 ? 0 : bump_('KIND_N:' + kind);
      row = [now, n, school, region, kind, lat, lng, sido, hire, move, '', sidoRank, kindRank, now, sido, kind];
      sh.appendRow(row);
      if (n > 0) PropertiesService.getScriptProperties().setProperty('LAST_NO', String(n));
    }
    SpreadsheetApp.flush();
    // 새로 등록했거나 학교를 옮겼으면 GitHub에 새 학교 교육과정 받기를 요청한다(국내 학교만).
    kick = (at < 0 || d.action === 'move') && !abroad;
    return out_({ ok: true, updated: at >= 0, record: record_(row), total: all.length + (at >= 0 ? 0 : 1) });
  } catch (err) {
    return out_({ ok: false, error: '저장하지 못했습니다.' });
  } finally {
    lock.releaseLock();
    if (kick) kickGithub_();
  }
}

/* GitHub 교육과정 받기 요청 ------------------------------------------------------
 * 등록이 생기면 school-calendar 저장소의 자동 작업(calendar.yml)을 '새 학교만 받기'로 실행한다.
 * GitHub 예약 실행은 늦어지거나 빠질 수 있어서, 등록 순간에 직접 부른다.
 * 스크립트 속성 GITHUB_TOKEN: 세분화된 개인 액세스 토큰(저장소 informatic-hub/school-calendar만, Actions 읽기·쓰기).
 * 토큰이 없거나 요청이 실패해도 등록은 그대로 성공한다. 매일 새벽 전체 업데이트가 뒤를 받친다.
 */
const GH_DISPATCH = 'https://api.github.com/repos/informatic-hub/school-calendar/actions/workflows/calendar.yml/dispatches';
function kickGithub_() {
  try {
    const token = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
    if (!token) return 0;
    const r = UrlFetchApp.fetch(GH_DISPATCH, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      payload: JSON.stringify({ ref: 'main', inputs: { quick: 'true', only_profiles: 'true' } }),
    });
    return r.getResponseCode();
  } catch (err) {
    return -1;
  }
}

// 편집기에서 한 번 실행한다: 외부 요청 권한을 승인하고, GitHub 요청이 되는지 시험한다.
// 결과 204면 성공(GitHub Actions에 실행이 하나 생긴다). 401·403·404면 토큰이나 권한을 다시 확인한다.
function checkGithub() {
  const token = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!token) { Logger.log('스크립트 속성에 GITHUB_TOKEN이 없습니다.'); return; }
  const code = kickGithub_();
  Logger.log(code === 204 ? '성공: GitHub에 새 학교 받기를 요청했습니다(204).' : 'GitHub 응답 ' + code + ': 토큰의 저장소와 Actions 권한을 확인해 주세요.');
}

// 공개 집계 (GET)
function doGet(e) {
  const y = schoolYear_();
  const schools = {}, sido = {};
  const career = [0, 0, 0, 0, 0, 0], tenure = [0, 0, 0, 0, 0];   // 전국 분포(구간별 인원)
  const cBin = (n) => (n <= 1 ? 0 : n <= 3 ? 1 : n <= 10 ? 2 : n <= 20 ? 3 : n <= 30 ? 4 : 5);
  let total = 0, newTotal = 0, lowTotal = 0, moved = 0;
  const kinds = { 중: 0, 고: 0 }, joins = [];
  const all = rows_(sheet_());
  migrate_(all);
  all.forEach((r) => {
    if (!r[2]) return;
    if (kinds[r[4]] !== undefined) kinds[r[4]]++;
    joins.push([day_(r[13]) || day_(r[0]), r[7], r[4]]);   // 최근 등록: 날짜·시도·학교급만(번호와 학교는 내보내지 않는다)
    const key = r[2] + '|' + r[3];
    if (!schools[key]) schools[key] = [r[2], r[3], r[4], Number(r[5]), Number(r[6]), 0];
    schools[key][5]++;
    const c = y - Number(r[8]) + 1, t = y - Number(r[9]) + 1;   // 교직 몇 년차, 이 학교 몇 년째
    const s = sido[r[7]] || (sido[r[7]] = { n: 0, newN: 0, lowN: 0, c: 0, t: 0 });
    s.n++; s.c += c; s.t += t;
    if (c <= NEW_YEARS) { s.newN++; newTotal++; }
    if (c <= LOW_YEARS) { s.lowN++; lowTotal++; }
    if (r[10]) moved++;
    career[cBin(c)]++; tenure[Math.min(Math.max(t, 1), 5) - 1]++;
    total++;
  });
  const bySido = Object.keys(sido).map((k) => {
    const s = sido[k];
    return s.n >= MIN_CELL
      ? { sido: k, n: s.n, newN: s.newN, lowN: s.lowN, career: Math.round((s.c / s.n) * 10) / 10, tenure: Math.round((s.t / s.n) * 10) / 10 }
      : { sido: k, n: s.n };
  });
  const big = total >= MIN_CELL;
  return out_({
    ok: true,
    year: y,
    needCode: !!joinCode_(),
    total: total,
    next: nextNo_(all),
    kinds: kinds,
    recent: joins.slice(-8).reverse(),
    newTotal: big ? newTotal : null,
    lowTotal: big ? lowTotal : null,
    moved: big ? moved : null,
    schools: Object.keys(schools).map((k) => schools[k]),
    sido: bySido,
    career: big ? career : null,
    tenure: big ? tenure : null,
    rules: { minCell: MIN_CELL, newYears: NEW_YEARS, lowYears: LOW_YEARS },
  });
}
