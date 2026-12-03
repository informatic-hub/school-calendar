/******************** 회원 학교 등록 백엔드 (Google Apps Script) ********************
 * 함께 자라기 커뮤니티 허브 · 학사일정 캘린더의 '회원 학교 지도'가 사용한다.
 *
 * 저장: 이 스크립트가 붙은 구글 시트의 'members' 탭(관리자만 볼 수 있음).
 * 공개: doGet은 집계만 돌려준다. 이름은 받지 않고, 학교별 인원수와
 *       시도별 통계(3명 이상인 시도만)만 내보낸다. 토큰과 연도 원자료는 내보내지 않는다.
 *
 * 배포: 확장 프로그램 → Apps Script → 배포 → 새 배포 → 웹 앱
 *       (실행: 나, 액세스: 모든 사용자). 받은 /exec 주소를 web/config.js의 REGISTER_API에 넣는다.
 * 선택: 프로젝트 설정 → 스크립트 속성에 JOIN_CODE를 넣으면 모임 코드를 아는 사람만 등록할 수 있다.
 *********************************************************************************/

const SHEET = 'members';
const HEAD = ['시각', '토큰', '학교', '지역', '학교급', '위도', '경도', '시도', '임용연도', '전입연도'];
const MIN_CELL = 3;        // 이보다 적은 시도는 연수 통계를 숨긴다
const NEW_YEARS = 3;       // 임용 3년 이내를 신규로 본다

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET);
  if (!sh) {
    sh = ss.insertSheet(SHEET);
    sh.appendRow(HEAD);
    sh.setFrozenRows(1);
  }
  return sh;
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function thisYear_() {
  return Number(Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy'));
}

function rows_() {
  const sh = sheet_();
  const n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, 1, n, HEAD.length).getValues() : [];
}

// 등록·수정·삭제 (POST, 본문은 JSON 문자열)
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const d = JSON.parse(e.postData.contents);
    const code = PropertiesService.getScriptProperties().getProperty('JOIN_CODE');
    if (code && String(d.code || '').trim() !== code) return out_({ ok: false, error: '모임 코드가 맞지 않습니다.' });

    // 너무 잦은 요청 막기(1분에 60건)
    const cache = CacheService.getScriptCache();
    const hits = Number(cache.get('hits') || 0);
    if (hits > 60) return out_({ ok: false, error: '잠시 뒤에 다시 시도해 주세요.' });
    cache.put('hits', String(hits + 1), 60);

    const token = String(d.token || '');
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return out_({ ok: false, error: '잘못된 요청입니다.' });
    const sh = sheet_();
    const all = rows_();
    let at = -1;
    for (let i = 0; i < all.length; i++) if (all[i][1] === token) { at = i; break; }

    if (d.action === 'delete') {
      if (at >= 0) sh.deleteRow(at + 2);
      return out_({ ok: true, deleted: at >= 0 });
    }

    const y = thisYear_();
    const hire = Number(d.hire), move = Number(d.move);
    const school = String(d.school || '').slice(0, 60), region = String(d.region || '').slice(0, 40);
    const kind = ['중', '고'].indexOf(d.kind) >= 0 ? d.kind : '';
    const lat = Number(d.lat), lng = Number(d.lng);
    if (!school || !region || !kind) return out_({ ok: false, error: '학교를 목록에서 골라 주세요.' });
    if (!(lat > 32 && lat < 39.5 && lng > 124 && lng < 132)) return out_({ ok: false, error: '학교 위치가 올바르지 않습니다.' });
    if (!(hire >= 1970 && hire <= y)) return out_({ ok: false, error: '임용연도를 확인해 주세요.' });
    if (!(move >= hire && move <= y)) return out_({ ok: false, error: '전입연도는 임용연도와 올해 사이여야 합니다.' });
    const sido = region.split(' ')[0];
    const row = [new Date(), token, school, region, kind, lat, lng, sido, hire, move];
    if (at >= 0) sh.getRange(at + 2, 1, 1, HEAD.length).setValues([row]);
    else sh.appendRow(row);
    return out_({ ok: true, updated: at >= 0 });
  } catch (err) {
    return out_({ ok: false, error: '저장하지 못했습니다.' });
  } finally {
    lock.releaseLock();
  }
}

// 공개 집계 (GET)
function doGet(e) {
  const y = thisYear_();
  const schools = {}, sido = {};
  const career = [0, 0, 0, 0, 0], tenure = [0, 0, 0, 0, 0];   // 전국 분포(구간별 인원)
  const cBin = (n) => (n <= 3 ? 0 : n <= 10 ? 1 : n <= 20 ? 2 : n <= 30 ? 3 : 4);
  const tBin = (n) => (n <= 1 ? 0 : n <= 2 ? 1 : n <= 3 ? 2 : n <= 4 ? 3 : 4);
  let total = 0, newTotal = 0;
  rows_().forEach((r) => {
    if (!r[2]) return;
    const key = r[2] + '|' + r[3];
    if (!schools[key]) schools[key] = [r[2], r[3], r[4], Number(r[5]), Number(r[6]), 0];
    schools[key][5]++;
    const c = y - Number(r[8]) + 1, t = y - Number(r[9]) + 1;   // 몇 년차, 이 학교 몇 년째
    const s = sido[r[7]] || (sido[r[7]] = { n: 0, newN: 0, c: 0, t: 0 });
    s.n++; s.c += c; s.t += t;
    if (c <= NEW_YEARS) { s.newN++; newTotal++; }
    career[cBin(c)]++; tenure[tBin(t)]++;
    total++;
  });
  const bySido = Object.keys(sido).map((k) => {
    const s = sido[k];
    return s.n >= MIN_CELL
      ? { sido: k, n: s.n, newN: s.newN, career: Math.round((s.c / s.n) * 10) / 10, tenure: Math.round((s.t / s.n) * 10) / 10 }
      : { sido: k, n: s.n };
  });
  const big = total >= MIN_CELL;
  return out_({
    ok: true,
    year: y,
    needCode: !!PropertiesService.getScriptProperties().getProperty('JOIN_CODE'),
    total: total,
    newTotal: big ? newTotal : null,
    schools: Object.keys(schools).map((k) => schools[k]),
    sido: bySido,
    career: big ? career : null,
    tenure: big ? tenure : null,
    rules: { minCell: MIN_CELL, newYears: NEW_YEARS },
  });
}
