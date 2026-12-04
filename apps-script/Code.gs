/******************** 회원 학교 등록 백엔드 (Google Apps Script) ********************
 * 함께 자라기 커뮤니티 허브 · 학사일정 캘린더의 '회원 학교 지도'가 사용한다.
 *
 * 저장: 이 스크립트가 붙은 구글 시트의 'members' 탭(관리자만 볼 수 있음).
 * 공개: doGet은 집계만 돌려준다. 이름은 받지 않고, 학교별 인원수와
 *       시도별 통계(3명 이상인 시도만)만 내보낸다. 토큰과 연도 원자료는 내보내지 않는다.
 *
 * 모임 코드: 등록·수정·학교 옮기기·삭제·불러오기에는 모임 코드가 필요하다.
 *   스크립트 속성 JOIN_CODE에 넣거나, 저장소에 올리지 않는 Secret.gs에
 *   const JOIN_CODE_DEFAULT = '...'; 로 둔다(스크립트 속성이 우선).
 *
 * 배포: 배포 → 새 배포 → 웹 앱(실행: 나, 액세스: 모든 사용자).
 *       받은 /exec 주소를 web/config.js의 REGISTER_API에 넣는다.
 *********************************************************************************/

const SHEET = 'members';
const HEAD = ['시각', '토큰', '학교', '지역', '학교급', '위도', '경도', '시도', '임용연도', '전입연도', '이전 학교 기록'];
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
  } else if (sh.getLastColumn() < HEAD.length) {
    sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]);   // 열이 늘면 머리글만 다시 쓴다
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

function record_(r) {
  return { school: r[2], region: r[3], kind: r[4], lat: Number(r[5]), lng: Number(r[6]), hire: Number(r[8]), move: Number(r[9]), history: String(r[10] || '') };
}

// 등록·수정·학교 옮기기·삭제·불러오기 (POST, 본문은 JSON 문자열)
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

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return out_({ ok: false, error: '등록 요청이 몰렸습니다. 잠시 뒤에 다시 시도해 주세요.' });
  try {
    const sh = sheet_();
    const all = rows_(sh);

    // 내 등록 찾기: 모임 코드를 아는 회원은 서로 믿고 학교별 등록을 고를 수 있다.
    // 이름은 없으므로 임용연도·전입연도·등록일로 자기 등록을 알아본다.
    if (d.action === 'find') {
      const fs = String(d.school || ''), fr = String(d.region || '');
      const list = all.filter((r) => r[2] === fs && r[3] === fr).map((r) => ({
        token: String(r[1]), hire: Number(r[8]), move: Number(r[9]),
        at: r[0] instanceof Date ? Utilities.formatDate(r[0], 'Asia/Seoul', 'yyyy-MM-dd') : '',
      }));
      return out_({ ok: true, list: list });
    }

    const token = String(d.token || '').trim();
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return out_({ ok: false, error: '등록 정보가 올바르지 않습니다. 새로고침 후 다시 시도해 주세요.' });
    let at = -1;
    for (let i = 0; i < all.length; i++) if (all[i][1] === token) { at = i; break; }

    if (d.action === 'load') {
      if (at < 0) return out_({ ok: false, error: '이 등록 코드로 등록된 내용이 없습니다.' });
      return out_({ ok: true, record: record_(all[at]) });
    }
    if (d.action === 'delete') {
      if (at >= 0) sh.deleteRow(at + 2);
      return out_({ ok: true, deleted: at >= 0 });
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
    if (!(lat > 32 && lat < 39.5 && lng > 124 && lng < 132)) return out_({ ok: false, error: '학교 위치가 올바르지 않습니다.' });
    if (!(hire >= 1970 && hire <= y)) return out_({ ok: false, error: '임용연도를 확인해 주세요.' });
    if (!(move >= hire && move <= y)) return out_({ ok: false, error: '전입연도는 임용연도와 올해 사이여야 합니다.' });

    let history = at >= 0 ? String(all[at][10] || '') : '';
    if (d.action === 'move') {
      if (at < 0) return out_({ ok: false, error: '먼저 등록해 주세요.' });
      const old = all[at];
      if (old[2] === school && old[3] === region) return out_({ ok: false, error: '지금 등록된 학교와 같습니다.' });
      // 이전 학교 기록: 학교|지역|전입연도|떠난 학년도 를 ; 로 이어 붙인다
      history = (history ? history + ';' : '') + [old[2], old[3], old[9], move].join('|');
      history = history.slice(-500);
    }
    const sido = region.split(' ')[0];
    const row = [new Date(), token, school, region, kind, lat, lng, sido, hire, move, history];
    if (at >= 0) sh.getRange(at + 2, 1, 1, HEAD.length).setValues([row]);
    else sh.appendRow(row);
    SpreadsheetApp.flush();
    return out_({ ok: true, updated: at >= 0 });
  } catch (err) {
    return out_({ ok: false, error: '저장하지 못했습니다.' });
  } finally {
    lock.releaseLock();
  }
}

// 공개 집계 (GET)
function doGet(e) {
  const y = schoolYear_();
  const schools = {}, sido = {};
  const career = [0, 0, 0, 0, 0, 0], tenure = [0, 0, 0, 0, 0];   // 전국 분포(구간별 인원)
  const cBin = (n) => (n <= 1 ? 0 : n <= 3 ? 1 : n <= 10 ? 2 : n <= 20 ? 3 : n <= 30 ? 4 : 5);
  let total = 0, newTotal = 0, lowTotal = 0, moved = 0;
  rows_(sheet_()).forEach((r) => {
    if (!r[2]) return;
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
