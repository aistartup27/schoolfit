/**
 * 스쿨데이 (SchoolDay) — Google Apps Script 백엔드 (약 500명+ 동시 접속 대응 배치 동기화)
 *
 * [설치 및 배포 방법]
 * 1. https://script.google.com 접속 → '새 프로젝트' 생성 → 이 코드 전체를 Code.gs에 붙여넣기
 * 2. (권장 보안 설정) 좌측 메뉴 [프로젝트 설정] → [스크립트 속성]에 아래 항목 추가:
 *    - SCRIPT_SECRET : 임의의 긴 비밀번호 문자열 (스쿨데이 서버 Secrets의 GOOGLE_SCRIPT_SECRET과 동일하게 입력)
 *    - SPREADSHEET_ID : (선택) 기존 Google Sheets ID. 비워두면 첫 실행 시 자동으로 시트를 생성합니다.
 * 3. 우측 상단 [배포] → [새 배포] → 유형: [웹 앱]
 *    - 다음 사용자 권한으로 실행: 나(본인 계정)
 *    - 액세스 권한이 있는 사용자: 모든 사용자
 *    - [배포] 클릭 후 생성된 웹 앱 URL (https://script.google.com/macros/s/.../exec) 복사
 * 4. 스쿨데이 Secrets(환경변수)에 아래 2개 등록:
 *    - GOOGLE_SCRIPT_URL = 복사한 웹 앱 URL
 *    - GOOGLE_SCRIPT_SECRET = 2단계에서 설정한 SCRIPT_SECRET 값
 *
 * [500명 동시 접속 처리 구조]
 * - 스쿨데이 서버가 최대 50명씩 2초 간격으로 batchSync 묶음 전송 → Google Apps Script 동시 실행 제한(30개)을 초과하지 않음
 * - 시트 전체를 1회 일괄 읽기/쓰기(getValues/setValues) + LockService로 동시 수정 충돌 방지
 * - 4자리 비밀번호 원문은 절대 저장하지 않으며, 서버에서 생성된 scrypt 해시(pinSalt/pinHash)만 보관
 */

const SHEET_NAME = 'Accounts';
const HEADERS = [
  'normalizedUsername',
  'uid',
  'username',
  'displayName',
  'pinSalt',
  'pinHash',
  'createdAt',
  'updatedAt',
  'settingsJson',
  'todosJson',
  'ddaysJson',
];

const MAX_BATCH_SIZE = 100;
const ACCOUNT_CACHE_TTL_SEC = 30;

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function timingSafeEquals(a, b) {
  const strA = String(a || '');
  const strB = String(b || '');
  if (strA.length !== strB.length) return false;
  let diff = 0;
  for (let i = 0; i < strA.length; i++) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

function isAuthorized(payload) {
  const configuredSecret =
    PropertiesService.getScriptProperties().getProperty('SCRIPT_SECRET') || '';
  if (!configuredSecret) {
    // SCRIPT_SECRET 미설정 시에도 동작하지만, 운영 시 설정을 강력 권장합니다.
    return true;
  }
  return timingSafeEquals(payload && payload.secret, configuredSecret);
}

function getOrCreateAccountsSheet() {
  const props = PropertiesService.getScriptProperties();
  let ss = null;

  const configuredId = props.getProperty('SPREADSHEET_ID');
  if (configuredId) {
    ss = SpreadsheetApp.openById(configuredId);
  } else {
    try {
      ss = SpreadsheetApp.getActiveSpreadsheet();
    } catch (e) {
      ss = null;
    }
    if (!ss) {
      ss = SpreadsheetApp.create('SchoolDay_Accounts_DB');
      props.setProperty('SPREADSHEET_ID', ss.getId());
    }
  }

  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
  }

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
  }

  return sheet;
}

function safeJsonParse(raw, fallback) {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}

function rowToAccount(row) {
  const normalizedUsername = String(row[0] || '').trim().toLowerCase();
  const uid = String(row[1] || '').trim();
  const username = String(row[2] || '').trim();
  const displayName = String(row[3] || '').trim();
  const pinSalt = String(row[4] || '').trim();
  const pinHash = String(row[5] || '').trim();
  const createdAt = String(row[6] || '').trim();
  const updatedAt = String(row[7] || createdAt).trim();

  if (!normalizedUsername || !uid || !pinSalt || !pinHash) return null;

  return {
    normalizedUsername: normalizedUsername,
    uid: uid,
    username: username || normalizedUsername,
    displayName: displayName || username || normalizedUsername,
    pinSalt: pinSalt,
    pinHash: pinHash,
    createdAt: createdAt || new Date().toISOString(),
    syncState: {
      settings: safeJsonParse(row[8], null),
      todos: safeJsonParse(row[9], []),
      customDDays: safeJsonParse(row[10], []),
      updatedAt: updatedAt || createdAt || new Date().toISOString(),
    },
  };
}

function accountToRow(acc) {
  const normalized = String(acc.normalizedUsername || acc.username || '')
    .trim()
    .toLowerCase();
  const syncState = acc.syncState || {};
  const createdAt = String(acc.createdAt || new Date().toISOString());
  const updatedAt = String(acc.updatedAt || syncState.updatedAt || createdAt);

  return [
    normalized,
    String(acc.uid || ''),
    String(acc.username || normalized),
    String(acc.displayName || acc.username || normalized),
    String(acc.pinSalt || ''),
    String(acc.pinHash || ''),
    createdAt,
    updatedAt,
    JSON.stringify(syncState.settings !== undefined ? syncState.settings : null),
    JSON.stringify(Array.isArray(syncState.todos) ? syncState.todos.slice(0, 200) : []),
    JSON.stringify(Array.isArray(syncState.customDDays) ? syncState.customDDays.slice(0, 50) : []),
  ];
}

function upsertAccountsBatch(accounts) {
  if (!Array.isArray(accounts) || accounts.length === 0) {
    return { ok: true, upserted: 0 };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(25000);

  try {
    const sheet = getOrCreateAccountsSheet();
    const lastRow = sheet.getLastRow();
    const existingRows =
      lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, HEADERS.length).getValues() : [];

    const rowIndexByUser = {};
    for (let i = 0; i < existingRows.length; i++) {
      const key = String(existingRows[i][0] || '')
        .trim()
        .toLowerCase();
      if (key) {
        rowIndexByUser[key] = i;
      }
    }

    const cache = CacheService.getScriptCache();
    const cacheUpdates = {};
    const newRows = [];
    let updatedExisting = false;
    let upserted = 0;

    const limited = accounts.slice(0, MAX_BATCH_SIZE);
    for (let i = 0; i < limited.length; i++) {
      const acc = limited[i];
      if (!acc || typeof acc !== 'object') continue;
      const key = String(acc.normalizedUsername || acc.username || '')
        .trim()
        .toLowerCase();
      if (!key || !acc.uid || !acc.pinSalt || !acc.pinHash) continue;

      const nextRow = accountToRow(acc);
      if (rowIndexByUser[key] !== undefined) {
        existingRows[rowIndexByUser[key]] = nextRow;
        updatedExisting = true;
      } else {
        rowIndexByUser[key] = existingRows.length + newRows.length;
        newRows.push(nextRow);
      }

      const serialized = JSON.stringify(rowToAccount(nextRow));
      if (serialized.length < 95000) {
        cacheUpdates['acc:' + key] = serialized;
      }
      upserted += 1;
    }

    if (updatedExisting && existingRows.length > 0) {
      sheet.getRange(2, 1, existingRows.length, HEADERS.length).setValues(existingRows);
    }
    if (newRows.length > 0) {
      const startRow = 2 + existingRows.length;
      sheet.getRange(startRow, 1, newRows.length, HEADERS.length).setValues(newRows);
    }

    if (Object.keys(cacheUpdates).length > 0) {
      try {
        cache.putAll(cacheUpdates, ACCOUNT_CACHE_TTL_SEC);
      } catch (e) {
        // Ignore cache quota errors
      }
    }

    return { ok: true, upserted: upserted };
  } finally {
    lock.releaseLock();
  }
}

function loadAllAccounts() {
  const sheet = getOrCreateAccountsSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return { ok: true, accounts: [] };
  }

  const values = sheet.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
  const accounts = [];
  for (let i = 0; i < values.length; i++) {
    const acc = rowToAccount(values[i]);
    if (acc) accounts.push(acc);
  }
  return { ok: true, accounts: accounts };
}

function getSingleAccount(normalizedUsername) {
  const key = String(normalizedUsername || '')
    .trim()
    .toLowerCase();
  if (!key) return { ok: true, account: null };

  const cache = CacheService.getScriptCache();
  const cached = cache.get('acc:' + key);
  if (cached) {
    return { ok: true, account: safeJsonParse(cached, null) };
  }

  const sheet = getOrCreateAccountsSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return { ok: true, account: null };

  const values = sheet.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
  for (let i = 0; i < values.length; i++) {
    const rowKey = String(values[i][0] || '')
      .trim()
      .toLowerCase();
    if (rowKey === key) {
      const acc = rowToAccount(values[i]);
      if (acc) {
        try {
          const serialized = JSON.stringify(acc);
          if (serialized.length < 95000) {
            cache.put('acc:' + key, serialized, ACCOUNT_CACHE_TTL_SEC);
          }
        } catch (e) {
          // Ignore cache errors
        }
      }
      return { ok: true, account: acc };
    }
  }
  return { ok: true, account: null };
}

function doGet() {
  return jsonResponse({
    ok: true,
    service: 'SchoolDay Apps Script Backend',
    version: '2.0-batch-500',
  });
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ ok: false, error: 'EMPTY_BODY' });
    }

    const payload = JSON.parse(e.postData.contents);
    if (!isAuthorized(payload)) {
      return jsonResponse({ ok: false, error: 'UNAUTHORIZED' });
    }

    const action = String(payload.action || '');

    if (action === 'batchSync') {
      return jsonResponse(upsertAccountsBatch(payload.accounts));
    }
    if (action === 'loadAll') {
      return jsonResponse(loadAllAccounts());
    }
    if (action === 'getAccount') {
      return jsonResponse(getSingleAccount(payload.normalizedUsername));
    }
    if (action === 'register' || action === 'sync') {
      if (payload.account) {
        return jsonResponse(upsertAccountsBatch([payload.account]));
      }
      return jsonResponse({ ok: true, ignored: true });
    }

    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION' });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: 'SERVER_ERROR',
      message: String(err && err.message ? err.message : err),
    });
  }
}
