/**
 * SIDIKBank Google Sheets Logger v8.8
 *
 * IMPORTANT:
 * - URL Web App /exec tetap sama setelah deployment versi baru.
 * - SPREADSHEET_ID boleh disimpan di Script Properties; fallback ke ID di bawah
 *   dipakai agar deployment lama tetap bekerja.
 * - TRANSFER sukses otomatis membuat MUTASI + SALDO.
 * - Sesama bank (internal): membuat mutasi OUT pengirim + IN penerima.
 * - Antar bank (interbank): membuat mutasi OUT pengirim saja.
 * - Fee dan saldo diambil dari payload transaksi server, bukan dihitung ulang
 *   di Google Sheets.
 */

const SPREADSHEET_ID = '1xRlDys0osC60EHhXu4p0DT7EL8KfHY73Eo32ZmquE_s';
const LOGGER_VERSION = '8.9.3';
const DEFAULT_TIMEZONE = 'Asia/Jakarta';

const SHEETS = {
  LOGIN: 'Login History',
  DEVICE: 'Device Logs',
  IP: 'IP Logs',
  REGISTRASI: 'Registrasi',
  TRANSFER: 'Transfer',
  QRIS: 'QRIS',
  MUTASI: 'Mutasi Bank',
  SALDO: 'Saldo Rekening',
  PASSWORD: 'Password History',
  PIN: 'PIN History'
};

const HEADERS = {
  LOGIN: ['Waktu','Reference','Status','User ID','Email','Username','Nomor Rekening','Device ID','Device Name','User Agent','IP Address','Message','Event'],
  DEVICE: ['Waktu','User ID','Email','Device ID','Device Name','User Agent','IP Address','Event'],
  IP: ['Waktu','User ID','Email','IP Address','Status','Device ID','User Agent','Event'],
  REGISTRASI: ['Waktu','Reference','Status','User ID','Email','Nama Lengkap','Nomor Rekening','IP Address','Device ID','Message','Event'],
  TRANSFER: ['Waktu','Reference','Dari Rekening','Ke Rekening','Jumlah','Saldo Pengirim','Saldo Penerima','Status','Fee','Jenis Transfer','Bank Code','Method','Description','Event'],
  QRIS: ['Waktu','Reference','From Account','To Account','Merchant','Amount','Balance','Status','Fee','Method','Description','Event'],
  MUTASI: ['Waktu','Event','Reference','Type','Direction','Dari Rekening','Ke Rekening','Rekening Mutasi','Jumlah','Saldo','Status','Fee','Merchant','Description','Jenis Transfer','Bank Code','Method'],
  SALDO: ['Waktu','Nomor Rekening','Saldo','Reference','Status','Sumber','Event'],
  PASSWORD: ['Waktu','Reference','Action','Status','User ID','Email','IP Address','Message','Event'],
  PIN: ['Waktu','Reference','Action','Status','User ID','Email','Nomor Rekening','Display Mode','Bahasa','IP Address','Message','Event']
};

function doGet() {
  try {
    const ss = getSpreadsheet();
    return jsonResponse({
      success: true,
      service: 'SIDIKBank Google Sheets Logger',
      version: LOGGER_VERSION,
      status: 'online',
      spreadsheet: ss.getName(),
      spreadsheetId: ss.getId(),
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    return jsonResponse({
      success: false,
      service: 'SIDIKBank Google Sheets Logger',
      version: LOGGER_VERSION,
      error: String(error.message || error)
    });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const data = parseRequest(e);
    if (!data || Object.keys(data).length === 0) {
      throw new Error('POST data tidak ditemukan');
    }

    const event = normalizeEvent(String(data.event || data.type || 'MUTASI'));
    // PASSWORD is a first-class audit event. It must be accepted before any
    // sheet lookup so reset/change-password requests are never rejected.
    const allowedEvents = ['LOGIN','TRANSFER','QRIS','MUTASI','SALDO','REGISTRASI','PASSWORD','PIN','MUTASI_BATCH'];
    if (allowedEvents.indexOf(event) === -1) {
      throw new Error('Event tidak valid: ' + event);
    }
    const ss = getSpreadsheet();

    lock.waitLock(15000);

    // Tulis event utama hanya sekali per reference.
    const reference = String(data.reference || '').trim();
    // MUTASI_BATCH is a transport wrapper, not a row to store itself.
    const mainSheet = event === 'MUTASI_BATCH' ? getSheet(ss, 'MUTASI') : getSheet(ss, event);
    if (event === 'REGISTRASI') {
      // Registration is upserted by user/email so PENDING can become SUCCESS
      // and receive the bank account number once the banking account exists.
      upsertRegistration(ss, data);
    } else if (event === 'PASSWORD') {
      // Password events are written by writePasswordEvent() below.
      // Do not append a generic MUTASI row to Password History.
    } else if (event !== 'MUTASI_BATCH' && (!reference || !hasReference(mainSheet, reference))) {
      mainSheet.appendRow(buildMainRow(event, data));
    }

    let mutationCreated = false;
    let mutationCount = 0;

    if (event === 'LOGIN') {
      writeLoginCompanionLogs(ss, data);
    } else if (event === 'PASSWORD') {
      writePasswordEvent(ss, data);
    } else if (event === 'PIN') {
      writePinEvent(ss, data);
    } else if (event === 'SALDO') {
      const result = writeBalanceSnapshot(ss, data);
      mutationCreated = result.created;
      mutationCount = result.count;
    } else if (event === 'TRANSFER' && isSuccess(data.status)) {
      const result = writeTransferMutations(ss, data);
      mutationCreated = result.created;
      mutationCount = result.count;
    } else if (event === 'QRIS' && isSuccess(data.status)) {
      const result = writeQrisMutation(ss, data);
      mutationCreated = result.created;
      mutationCount = result.count;
    } else if (event === 'MUTASI' && isSuccess(data.status)) {
      const result = writeGenericMutation(ss, data);
      mutationCreated = result.created;
      mutationCount = result.count;
    } else if (event === 'MUTASI_BATCH') {
      const result = writeMutationBatch(ss, Array.isArray(data.items) ? data.items : []);
      mutationCreated = result.created;
      mutationCount = result.count;
    }

    SpreadsheetApp.flush();

    return jsonResponse({
      success: true,
      service: 'SIDIKBank Google Sheets Logger',
      version: LOGGER_VERSION,
      event: event,
      sheet: mainSheet.getName(),
      reference: reference,
      mutationCreated: mutationCreated,
      mutationCount: mutationCount,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error(error && error.stack ? error.stack : error);
    return jsonResponse({
      success: false,
      service: 'SIDIKBank Google Sheets Logger',
      version: LOGGER_VERSION,
      error: String(error && error.message ? error.message : error),
      timestamp: new Date().toISOString()
    });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function getSpreadsheet() {
  const propertyId = String(PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID') || '').trim();
  const id = propertyId || SPREADSHEET_ID;
  if (!id) throw new Error('SPREADSHEET_ID belum dikonfigurasi.');

  try {
    return SpreadsheetApp.openById(id);
  } catch (error) {
    throw new Error('Gagal membuka Spreadsheet ' + id + ': ' + error.message);
  }
}

function getSheet(ss, event) {
  const name = SHEETS[event] || SHEETS.MUTASI;
  const key = event === 'SALDO' ? 'SALDO' : (HEADERS[event] ? event : 'MUTASI');
  let sheet = ss.getSheetByName(name);

  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, HEADERS[key].length).setValues([HEADERS[key]]);
    sheet.setFrozenRows(1);
  } else {
    ensureHeaders(sheet, HEADERS[key]);
  }
  return sheet;
}

function ensureHeaders(sheet, headers) {
  const width = Math.max(sheet.getLastColumn(), headers.length, 1);
  const current = sheet.getRange(1, 1, 1, width).getDisplayValues()[0].map(String);
  const same = headers.length === current.slice(0, headers.length).length && headers.every(function(h, i) { return current[i] === h; });
  if (same) {
    sheet.setFrozenRows(1);
    return;
  }

  // Migrate known legacy column layouts without deleting data.
  const lastRow = sheet.getLastRow();
  const oldHeaders = current.filter(function(h) { return h !== ''; });
  const rows = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, Math.max(oldHeaders.length, 1)).getValues() : [];
  const indexByHeader = {};
  oldHeaders.forEach(function(h, i) { if (h) indexByHeader[h] = i; });
  const migrated = rows.map(function(row) {
    return headers.map(function(h) {
      return Object.prototype.hasOwnProperty.call(indexByHeader, h) ? row[indexByHeader[h]] : '';
    });
  });

  sheet.clearContents();
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  if (migrated.length) {
    sheet.getRange(2, 1, migrated.length, headers.length).setValues(migrated);
  }
  sheet.setFrozenRows(1);
}


function buildMainRow(event, d) {
  const now = new Date();
  switch (event) {
    case 'LOGIN':
      return [now,d.reference||'',d.status||'',d.userId||'',d.email||d.username||'',d.username||'',d.accountNumber||'',d.deviceId||'',d.deviceName||'',d.userAgent||'',d.ipAddress||'',d.message||'','LOGIN'];
    case 'DEVICE':
      return [now,d.userId||'',d.email||d.username||'',d.deviceId||'',d.deviceName||'',d.userAgent||'',d.ipAddress||'','DEVICE_LOGS'];
    case 'IP':
      return [now,d.userId||'',d.email||d.username||'',d.ipAddress||'',d.status||'',d.deviceId||'',d.userAgent||'','IP_LOGS'];
    case 'REGISTRASI':
      return [now,d.reference||'',d.status||'',d.userId||'',d.email||'',d.fullName||d.username||'',d.accountNumber||'',d.ipAddress||'',d.deviceId||'',d.message||'','REGISTRASI'];
    case 'TRANSFER':
      return [now,d.reference||'',d.fromAccount||'',d.toAccount||'',num(d.amount),num(d.balance),blankNumber(d.toBalance),d.status||'',num(d.fee),transferLabel(d.transferType),d.bankCode||'',methodLabel(d),d.description||'','TRANSFER'];
    case 'QRIS':
      return [now,d.reference||'',d.fromAccount||'',d.toAccount||'',d.merchantName||'',num(d.amount),blankNumber(d.balance),d.status||'',num(d.fee),d.method||'qris',d.description||'','QRIS'];
    default:
      return [now,d.reference||'',d.type||'MUTASI',d.direction||'',d.status||'',d.fromAccount||'',d.toAccount||'',d.accountNumber||d.fromAccount||'',num(d.amount),blankNumber(d.balance),d.status||'',num(d.fee),d.merchantName||'',d.description||'',transferLabel(d.transferType),d.bankCode||'',methodLabel(d)];
  }
}


function upsertRegistration(ss, d) {
  const sheet = getSheet(ss, 'REGISTRASI');
  const userId = String(d.userId || '').trim();
  const email = String(d.email || '').trim().toLowerCase();
  const status = normalizeRegistrationStatus(d.status);
  const accountNumber = String(d.accountNumber || '').trim();
  const lastRow = sheet.getLastRow();

  // If a pending registration already exists for this user/email, update it.
  if (lastRow > 1 && (userId || email)) {
    const rows = sheet.getRange(2, 1, lastRow - 1, HEADERS.REGISTRASI.length).getValues();
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      const rowUserId = String(row[3] || '').trim();
      const rowEmail = String(row[4] || '').trim().toLowerCase();
      const rowStatus = normalizeRegistrationStatus(row[2]);
      if ((userId && rowUserId === userId) || (email && rowEmail === email)) {
        if (status === 'SUCCESS' || rowStatus === 'PENDING') {
          const targetRow = i + 2;
          const updated = [
            row[0] || new Date(),
            d.reference || row[1] || '',
            status,
            userId || rowUserId,
            email || rowEmail,
            d.fullName || row[5] || '',
            accountNumber || row[6] || '',
            d.ipAddress || row[7] || '',
            d.deviceId || row[8] || '',
            d.message || row[9] || '',
            'REGISTRASI'
          ];
          sheet.getRange(targetRow, 1, 1, updated.length).setValues([updated]);
          return { updated: true, row: targetRow };
        }
      }
    }
  }

  sheet.appendRow([
    new Date(),
    d.reference || '',
    status,
    userId,
    email,
    d.fullName || d.username || '',
    accountNumber,
    d.ipAddress || '',
    d.deviceId || '',
    d.message || '',
    'REGISTRASI'
  ]);
  return { updated: false, row: sheet.getLastRow() };
}

function normalizeRegistrationStatus(value) {
  const s = String(value || '').trim().toUpperCase();
  if (s === 'SUCCESS' || s === 'BERHASIL' || s === 'CONFIRMED') return 'SUCCESS';
  if (s === 'PENDING' || s === 'PENDING_CONFIRMATION' || s === 'MENUNGGU') return 'PENDING';
  return s || 'PENDING';
}

function writeLoginCompanionLogs(ss, d) {
  const device = getSheet(ss, 'DEVICE');
  const ip = getSheet(ss, 'IP');
  const deviceId = d.deviceId || '';
  const userId = d.userId || '';
  const email = d.email || d.username || '';
  const ipAddress = d.ipAddress || '';
  const ua = d.userAgent || '';

  if (deviceId || userId) {
    device.appendRow([new Date(), userId, email, deviceId, d.deviceName || '', ua, ipAddress, 'DEVICE_LOGS']);
  }
  if (ipAddress || userId) {
    ip.appendRow([new Date(), userId, email, ipAddress, d.status || '', deviceId, ua, 'IP_LOGS']);
  }
}

function writePasswordEvent(ss, d) {
  const sheet = getSheet(ss, 'PASSWORD');
  const ref = String(d.reference || ('PWD-' + Date.now())).trim();

  // Idempotent: one row per reference. Never store passwords or tokens.
  if (hasReference(sheet, ref)) return { created: false, count: 0 };

  sheet.appendRow([
    new Date(),
    ref,
    String(d.action || 'PASSWORD').trim(),
    String(d.status || '').trim().toUpperCase(),
    d.userId || '',
    d.email || '',
    d.ipAddress || '',
    d.message || '',
    'PASSWORD'
  ]);
  return { created: true, count: 1 };
}


function writePinEvent(ss, d) {
  const sheet = getSheet(ss, 'PIN');
  const ref = String(d.reference || ('PIN-' + Date.now())).trim();
  if (hasReference(sheet, ref)) return { created: false, count: 0 };

  // Security rule: never store the PIN, PIN hash, OTP, password or token.
  sheet.appendRow([
    new Date(),
    ref,
    String(d.action || 'PIN').trim(),
    String(d.status || '').trim().toUpperCase(),
    d.userId || '',
    d.email || '',
    d.accountNumber || '',
    d.displayMode || '',
    d.language || '',
    d.ipAddress || '',
    d.message || 'PIN transaksi diperbarui melalui Netlify',
    'PIN'
  ]);
  return { created: true, count: 1 };
}

function writeBalanceSnapshot(ss, d) {
  const saldo = getSheet(ss, 'SALDO');
  const account = String(d.accountNumber || d.fromAccount || '').trim();
  if (!account) throw new Error('accountNumber tidak ditemukan untuk SALDO');
  const balance = num(d.balance);
  const ref = String(d.reference || ('BAL-' + Date.now())).trim();
  const latest = findLatestSaldo(saldo, account);
  if (latest && String(latest.reference) === ref) return {created:false,count:0};
  saldo.appendRow([new Date(), account, balance, ref, d.status || 'SUCCESS', d.source || 'ACCOUNT-SNAPSHOT', 'SALDO']);
  return {created:true,count:1};
}

function writeTransferMutations(ss, d) {
  const mutasi = getSheet(ss, 'MUTASI');
  const saldo = getSheet(ss, 'SALDO');
  const ref = String(d.reference || '').trim();
  const from = String(d.fromAccount || d.sender || '').trim();
  const to = String(d.toAccount || d.receiver || '').trim();
  const amount = num(d.amount);
  const fee = num(d.fee);
  const senderBalance = num(d.balance);
  const receiverBalance = blankNumber(d.toBalance);
  const type = transferLabel(d.transferType);
  const method = methodLabel(d);

  if (!from) throw new Error('fromAccount/rekening pengirim tidak ditemukan');
  if (!amount || amount < 0) throw new Error('amount transfer tidak valid');

  let count = 0;

  // OUT pengirim. Saldo di sini adalah saldo setelah transaksi dari server.
  if (!hasMutation(mutasi, ref, 'out', from)) {
    mutasi.appendRow([
      new Date(),'TRANSFER',ref,'TRANSFER','out',from,to,from,amount,senderBalance,d.status||'',fee,'',d.description||'',type,d.bankCode||'',method
    ]);
    count++;
  }
  appendSaldoIfChanged(saldo, from, senderBalance, ref, d.status, 'TRANSFER-OUT');

  // IN penerima hanya untuk sesama SIDIKBank. Saldo penerima boleh kosong untuk backfill histori lama.
  if (isInternal(d.transferType) && to) {
    if (!hasMutation(mutasi, ref, 'in', to)) {
      mutasi.appendRow([
        new Date(),'TRANSFER',ref,'TRANSFER','in',from,to,to,amount,receiverBalance,d.status||'',0,'',d.description||'',type,'',method
      ]);
      count++;
    }
    appendSaldoIfChanged(saldo, to, receiverBalance, ref, d.status, 'TRANSFER-IN');
  }

  return {created: count > 0, count: count};
}

function writeQrisMutation(ss, d) {
  const mutasi = getSheet(ss, 'MUTASI');
  const saldo = getSheet(ss, 'SALDO');
  const ref = String(d.reference || '').trim();
  const account = String(d.fromAccount || d.sender || '').trim();
  if (!account) throw new Error('fromAccount QRIS tidak ditemukan');
  if (hasMutation(mutasi, ref, 'out', account)) return {created:false,count:0};

  mutasi.appendRow([
    new Date(),'QRIS',ref,'QRIS','out',account,d.toAccount||d.merchantName||'',account,num(d.amount),blankNumber(d.balance),d.status||'',num(d.fee),d.merchantName||'',d.description||'','', '',d.method||'qris'
  ]);
  appendSaldoIfChanged(saldo, account, num(d.balance), ref, d.status, 'QRIS');
  return {created:true,count:1};
}

function writeMutationBatch(ss, items) {
  let count = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i] || {};
    if (!isSuccess(item.status)) continue;
    const result = writeGenericMutation(ss, item);
    if (result.created) count += result.count;
  }
  return {created: count > 0, count: count};
}

function writeGenericMutation(ss, d) {
  const mutasi = getSheet(ss, 'MUTASI');
  const saldo = getSheet(ss, 'SALDO');
  const ref = String(d.reference || '').trim();
  const direction = String(d.direction || 'out').toLowerCase() === 'in' ? 'in' : 'out';
  const account = String(d.accountNumber || d.fromAccount || d.sender || '').trim();
  if (!account) return {created:false,count:0};
  if (hasMutation(mutasi, ref, direction, account)) return {created:false,count:0};

  mutasi.appendRow([
    new Date(),'MUTASI',ref,d.type||'MUTASI',direction,d.fromAccount||'',d.toAccount||'',account,num(d.amount),blankNumber(d.balance),d.status||'',num(d.fee),d.merchantName||'',d.description||'',transferLabel(d.transferType),d.bankCode||'',methodLabel(d)
  ]);
  appendSaldoIfChanged(saldo, account, num(d.balance), ref, d.status, 'MUTASI');
  return {created:true,count:1};
}

function appendSaldoIfChanged(sheet, account, balance, reference, status, source) {
  if (!account) return;
  const latest = findLatestSaldo(sheet, account);
  const n = num(balance);
  // Selalu simpan snapshot per transaksi/reference agar histori saldo tersedia.
  if (latest && String(latest.reference) === String(reference)) return;
  sheet.appendRow([new Date(),account,n,reference||'',status||'',source||'','SALDO']);
}

function findLatestSaldo(sheet, account) {
  const last = sheet.getLastRow();
  if (last < 2) return null;
  const values = sheet.getRange(2,1,last-1,7).getValues();
  for (let i = values.length - 1; i >= 0; i--) {
    if (String(values[i][1]) === String(account)) {
      return {reference: values[i][3], balance: values[i][2]};
    }
  }
  return null;
}

function hasReference(sheet, reference) {
  if (!reference || sheet.getLastRow() < 2) return false;
  const col = 2;
  const values = sheet.getRange(2,col,sheet.getLastRow()-1,1).getDisplayValues().flat();
  return values.indexOf(String(reference)) !== -1;
}

function hasMutation(sheet, reference, direction, account) {
  if (!reference || sheet.getLastRow() < 2) return false;
  const values = sheet.getRange(2,1,sheet.getLastRow()-1,8).getDisplayValues();
  for (let i=0;i<values.length;i++) {
    // Kolom: Waktu, Event, Reference, Type, Direction, Dari, Ke, Rekening Mutasi
    if (String(values[i][2]) === String(reference) && String(values[i][4]).toLowerCase() === String(direction).toLowerCase() && String(values[i][7]) === String(account)) return true;
  }
  return false;
}

function parseRequest(e) {
  if (!e || !e.postData || !e.postData.contents) throw new Error('POST data tidak ditemukan');
  const text = String(e.postData.contents).trim();
  if (!text) throw new Error('POST body kosong');
  try { return JSON.parse(text); } catch (error) { throw new Error('JSON tidak valid: ' + error.message); }
}

function normalizeEvent(value) {
  const raw = String(value || 'MUTASI').trim().toUpperCase();

  // Semua event reset/perubahan password diproses sebagai PASSWORD.
  if (raw === 'PASSWORD' ||
      raw === 'PASSWORD_RESET_REQUEST' ||
      raw === 'PASSWORD_RESET' ||
      raw === 'PASSWORD_CHANGE' ||
      raw === 'RESET_PASSWORD' ||
      raw === 'CHANGE_PASSWORD') {
    return 'PASSWORD';
  }

  if (raw === 'PIN' || raw === 'TRANSACTION_PIN' || raw === 'PIN_RESET' || raw === 'PIN_SET') return 'PIN';
  if (raw === 'REGISTRATION' || raw === 'REGISTER') return 'REGISTRASI';
  if (raw === 'DEVICE' || raw === 'DEVICE_LOG') return 'DEVICE_LOGS';
  if (raw === 'IP' || raw === 'IP_LOG') return 'IP_LOGS';
  if (raw === 'MUTATION' || raw === 'MUTATIONS') return 'MUTASI';
  if (raw === 'BALANCE') return 'SALDO';
  if (raw === 'QRIS_PAYMENT') return 'QRIS';

  return raw;
}

function isSuccess(status) { return String(status || '').trim().toUpperCase() === 'SUCCESS'; }
function isInternal(type) { return String(type || '').trim().toLowerCase() === 'internal'; }
function transferLabel(type) { return isInternal(type) ? 'Sesama Bank' : (String(type || '').toLowerCase() === 'interbank' ? 'Antar Bank' : value(type)); }
function methodLabel(d) {
  if (isInternal(d.transferType)) return 'internal';
  return String(d.method || '').trim().toLowerCase();
}
function value(v) { return v === null || v === undefined ? '' : v; }
function num(v) { if (v === null || v === undefined || v === '') return 0; const n = Number(v); return isNaN(n) ? 0 : n; }
function blankNumber(v) { return v === null || v === undefined || v === '' ? '' : num(v); }

function jsonResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

function testSpreadsheet() {
  const ss = getSpreadsheet();
  Logger.log('Spreadsheet: ' + ss.getName());
  Logger.log('ID: ' + ss.getId());
  Object.keys(SHEETS).forEach(function(k) { Logger.log(k + ': ' + getSheet(ss,k).getName()); });
}


/**
 * Manual test from Apps Script editor.
 * Run this after deploying the Web App version and granting permissions.
 * It writes one safe audit row to "Password History" without any password/token.
 */
function testPasswordEvent() {
  const payload = {
    event: 'PASSWORD',
    type: 'PASSWORD',
    reference: 'PWD-TEST-' + Date.now(),
    action: 'PASSWORD_RESET_REQUEST',
    status: 'REQUESTED',
    email: 'test@example.com',
    ipAddress: '127.0.0.1',
    userAgent: 'AppsScript-Test'
  };

  const result = doPost({
    postData: {
      contents: JSON.stringify(payload),
      type: 'application/json'
    }
  });

  Logger.log(result.getContent());
}
