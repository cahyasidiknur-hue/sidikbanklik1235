/**
 * SIDIKBank Google Sheets Logger v9.0.0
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
const LOGGER_VERSION = '9.0.11';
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
  PIN: 'PIN History',
  PROFILE: 'Profile History'
};

const HEADERS = {
  LOGIN: ['Waktu','Reference','Status','User ID','Email','Username','Nomor Rekening','Device ID','Device Name','User Agent','IP Address','Message','Event'],
  DEVICE: ['Waktu','User ID','Email','Device ID','Device Name','User Agent','IP Address','Event'],
  IP: ['Waktu','User ID','Email','IP Address','Status','Device ID','User Agent','Event'],
  REGISTRASI: ['Waktu','Reference','Status','User ID','Email','Username','No. Telepon','Nama Lengkap','Nomor Rekening','Bahasa','Nomor Kartu (Masked)','IP Address','Device ID','Message','Event'],
  TRANSFER: ['Waktu','Reference','Dari Rekening','Ke Rekening','Jumlah','Saldo Pengirim','Saldo Penerima','Status','Fee','Jenis Transfer','Bank Code','Method','Description','Event'],
  QRIS: ['Waktu','Reference','From Account','To Account','Merchant','Amount','Balance','Status','Fee','Method','Description','Event'],
  MUTASI: ['Waktu','Event','Reference','Type','Direction','Dari Rekening','Ke Rekening','Rekening Mutasi','Jumlah','Saldo','Status','Fee','Merchant','Description','Jenis Transfer','Bank Code','Method'],
  SALDO: ['Waktu','Nomor Rekening','Saldo','Reference','Status','Sumber','Event'],
  PASSWORD: ['Waktu','Reference','Action','Status','User ID','Email','IP Address','Message','Event'],
  PIN: ['Waktu','Reference','Action','Status','User ID','Email','Nomor Rekening','Display Mode','Bahasa','IP Address','Message','Event'],
  PROFILE: ['Waktu','Reference','Status','User ID','Email','Username','Nama Lengkap','No. Telepon','Nomor Rekening','Bahasa','Display Mode','Nomor Kartu (Masked)','IP Address','Message','Event']
};

function doGet(e) {
  try {
    const ss = getSpreadsheet();
    if (e && e.parameter && String(e.parameter.action || '').toLowerCase() === 'health') {
      return jsonResponse({ success: true, service: 'SIDIKBank Google Sheets Logger', version: LOGGER_VERSION, status: 'online', spreadsheet: ss.getName(), spreadsheetId: ss.getId(), sheets: Object.keys(SHEETS).map(function(key) { return SHEETS[key]; }), timestamp: new Date().toISOString() });
    }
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
    const allowedEvents = ['LOGIN','TRANSFER','QRIS','MUTASI','SALDO','REGISTRASI','PASSWORD','PIN','PROFILE','DEVICE_LOGS','IP_LOGS','MUTASI_BATCH'];
    if (allowedEvents.indexOf(event) === -1) {
      throw new Error('Event tidak valid: ' + event);
    }
    const ss = getSpreadsheet();

    lock.waitLock(15000);

    // Tulis event utama hanya sekali per reference.
    const reference = String(data.reference || '').trim();
    // MUTASI_BATCH is a transport wrapper, not a row to store itself.
    const mainSheet = event === 'MUTASI_BATCH' ? getSheet(ss, 'MUTASI') : (event === 'DEVICE_LOGS' ? getSheet(ss, 'DEVICE') : (event === 'IP_LOGS' ? getSheet(ss, 'IP') : getSheet(ss, event)));
    if (event === 'REGISTRASI') {
      // Registration is upserted by user/email so PENDING can become SUCCESS
      // and receive the bank account number once the banking account exists.
      upsertRegistration(ss, data);
    } else if (event === 'PASSWORD') {
      // Password events are written by writePasswordEvent() below.
      // Do not append a generic MUTASI row to Password History.
    } else if (event !== 'MUTASI_BATCH' && event !== 'DEVICE_LOGS' && event !== 'IP_LOGS' && (!reference || !hasReference(mainSheet, reference))) {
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
    } else if (event === 'PROFILE') {
      writeProfileEvent(ss, data);
    } else if (event === 'DEVICE_LOGS') {
      writeDeviceEvent(ss, data);
    } else if (event === 'IP_LOGS') {
      writeIpEvent(ss, data);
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

function createAllSheets() {
  const ss = getSpreadsheet();
  if (!ss) throw new Error('Spreadsheet tidak tersedia. Periksa SPREADSHEET_ID.');

  const created = [];
  Object.keys(SHEETS).forEach(function(key) {
    const existed = !!ss.getSheetByName(SHEETS[key]);
    getSheet(ss, key);
    if (!existed) created.push(SHEETS[key]);
  });

  SpreadsheetApp.flush();
  return {
    success: true,
    version: LOGGER_VERSION,
    spreadsheetId: ss.getId(),
    created: created,
    sheets: Object.keys(SHEETS).map(function(key) { return SHEETS[key]; }),
    timestamp: new Date().toISOString()
  };
}

/**
 * Repair/migrate all logger sheets to the current canonical schema.
 * Safe to run repeatedly; it does not intentionally delete rows.
 */
function repairLoggerSheets() {
  const ss = getSpreadsheet();
  const result = [];
  Object.keys(SHEETS).forEach(function(key) {
    const sheet = getSheet(ss, key);
    result.push({ key: key, name: sheet.getName(), rows: sheet.getLastRow(), columns: sheet.getLastColumn() });
  });
  SpreadsheetApp.flush();
  return { success: true, version: LOGGER_VERSION, spreadsheetId: ss.getId(), sheets: result };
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
  if (!sheet) throw new Error('Sheet kosong/tidak valid pada ensureHeaders().');
  if (!Array.isArray(headers) || !headers.length) throw new Error('Header kosong/tidak valid untuk sheet "' + sheet.getName() + '".');

  const expectedWidth = headers.length;
  const lastColumn = Math.max(sheet.getLastColumn(), 1);
  const lastRow = sheet.getLastRow();
  const current = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0].map(function(v) { return String(v || '').trim(); });
  const exact = expectedWidth === current.length && headers.every(function(h, i) { return current[i] === String(h).trim(); });

  // Header/data cells are logger output, never user-input validation cells.
  sheet.getRange(1, 1, Math.max(lastRow, 1), lastColumn).clearDataValidations();

  if (!exact) {
    const alias = {
      'Nomor Telepon': 'No. Telepon',
      'No Telepon': 'No. Telepon',
      'Phone': 'No. Telepon',
      'Card Number': 'Nomor Kartu (Masked)',
      'Nomor Kartu': 'Nomor Kartu (Masked)',
      'Masked Card': 'Nomor Kartu (Masked)',
      'User Email': 'Email',
      'Account Number': 'Nomor Rekening',
      'Rekening': 'Nomor Rekening'
    };
    const oldIndex = {};
    current.forEach(function(h, i) {
      if (h && oldIndex[h] === undefined) oldIndex[h] = i;
    });
    // Add alias positions without overwriting exact header matches.
    current.forEach(function(h, i) {
      const canonical = alias[h];
      if (canonical && oldIndex[canonical] === undefined) oldIndex[canonical] = i;
    });

    if (lastRow > 1) {
      const rows = sheet.getRange(2, 1, lastRow - 1, lastColumn).getValues();
      const migrated = rows.map(function(row) {
        return headers.map(function(h) {
          const idx = oldIndex[String(h).trim()];
          return idx === undefined ? '' : row[idx];
        });
      });

      // Rewrite only the canonical schema; this removes legacy H:L spill data
      // from sheets such as Saldo Rekening while preserving recognized fields.
      sheet.clearContents();
      sheet.getRange(1, 1, 1, expectedWidth).setValues([headers]);
      if (migrated.length) sheet.getRange(2, 1, migrated.length, expectedWidth).setValues(migrated);
    } else {
      sheet.getRange(1, 1, 1, expectedWidth).setValues([headers]);
    }
  }

  const nowLastColumn = Math.max(sheet.getLastColumn(), expectedWidth);
  if (nowLastColumn > expectedWidth) {
    sheet.getRange(1, expectedWidth + 1, Math.max(sheet.getLastRow(), 1), nowLastColumn - expectedWidth)
      .clearContent().clearFormat().clearDataValidations();
    // Delete truly empty trailing columns so the sheet's effective schema is
    // also clean when opened manually in Google Sheets.
    const maxCols = sheet.getMaxColumns();
    if (maxCols > expectedWidth) {
      try { sheet.deleteColumns(expectedWidth + 1, maxCols - expectedWidth); } catch (_) {}
    }
  }

  if (sheet.getLastRow() > 0) {
    sheet.getRange(1, 1, sheet.getLastRow(), expectedWidth).clearDataValidations();
  }
  formatLoggerSheet(sheet, headers);
  sheet.setFrozenRows(1);
}

function formatLoggerSheet(sheet, headers) {
  const width = headers.length;
  const rows = Math.max(sheet.getLastRow(), 1);
  const headerRange = sheet.getRange(1, 1, 1, width);
  headerRange.setFontWeight('bold');
  headerRange.setWrap(true);
  headerRange.setVerticalAlignment('middle');
  sheet.setRowHeight(1, 30);

  if (rows >= 1) {
    sheet.getRange(1, 1, rows, width).setVerticalAlignment('middle');
  }
  if (rows > 1) {
    sheet.getRange(2, 1, rows - 1, 1).setNumberFormat('dd/MM/yyyy HH:mm:ss');
  }

  const name = sheet.getName();
  if (name === SHEETS.SALDO) {
    if (rows > 1) sheet.getRange(2, 3, rows - 1, 1).setNumberFormat('#,##0');
    sheet.setColumnWidths(1, 7, 145);
    sheet.setColumnWidth(1, 155);
    sheet.setColumnWidth(2, 145);
    sheet.setColumnWidth(3, 125);
    sheet.setColumnWidth(4, 220);
    sheet.setColumnWidth(5, 100);
    sheet.setColumnWidth(6, 160);
    sheet.setColumnWidth(7, 100);
    if (rows > 1) sheet.getRange(2, 2, rows - 1, 1).setNumberFormat('@');
  } else if (name === SHEETS.MUTASI) {
    if (rows > 1) {
      sheet.getRange(2, 9, rows - 1, 2).setNumberFormat('#,##0');
      sheet.getRange(2, 12, rows - 1, 1).setNumberFormat('#,##0');
    }
    sheet.setColumnWidths(1, width, 125);
    sheet.setColumnWidth(1, 155);
    sheet.setColumnWidth(3, 220);
    sheet.setColumnWidth(6, 145);
    sheet.setColumnWidth(7, 145);
    sheet.setColumnWidth(8, 145);
    sheet.setColumnWidth(14, 220);
  } else if (name === SHEETS.TRANSFER) {
    if (rows > 1) {
      sheet.getRange(2, 5, rows - 1, 3).setNumberFormat('#,##0');
      sheet.getRange(2, 9, rows - 1, 1).setNumberFormat('#,##0');
    }
    sheet.setColumnWidths(1, width, 130);
    sheet.setColumnWidth(1, 155);
    sheet.setColumnWidth(2, 220);
    sheet.setColumnWidth(13, 220);
  } else if (name === SHEETS.QRIS) {
    if (rows > 1) {
      sheet.getRange(2, 6, rows - 1, 2).setNumberFormat('#,##0');
      sheet.getRange(2, 9, rows - 1, 1).setNumberFormat('#,##0');
    }
    sheet.setColumnWidths(1, width, 130);
    sheet.setColumnWidth(1, 155);
    sheet.setColumnWidth(2, 220);
    sheet.setColumnWidth(5, 180);
    sheet.setColumnWidth(11, 220);
  } else {
    sheet.setColumnWidths(1, width, 135);
    sheet.setColumnWidth(1, 155);
  }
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
      return [now,d.reference||'',d.status||'',d.userId||'',d.email||'',d.username||'',d.phone||'',d.fullName||'',d.accountNumber||'',d.language||'',maskCard(d.cardNumber),d.ipAddress||'',d.deviceId||'',d.message||'','REGISTRASI'];
    case 'TRANSFER':
      return [now,d.reference||'',d.fromAccount||'',d.toAccount||'',num(d.amount),num(d.balance),blankNumber(d.toBalance),d.status||'',num(d.fee),transferLabel(d.transferType),d.bankCode||'',methodLabel(d),d.description||'','TRANSFER'];
    case 'QRIS':
      return [now,d.reference||'',d.fromAccount||'',d.toAccount||'',d.merchantName||'',num(d.amount),blankNumber(d.balance),d.status||'',num(d.fee),d.method||'qris',d.description||'','QRIS'];
    case 'PROFILE':
      return [
        now,
        d.reference || '',
        d.status || '',
        d.userId || '',
        d.email || '',
        d.username || '',
        d.fullName || '',
        d.phone || '',
        d.accountNumber || '',
        d.language || '',
        d.displayMode || '',
        maskCard(d.cardNumber),
        d.ipAddress || '',
        d.message || '',
        'PROFILE'
      ];
    case 'SALDO':
      return [now,d.accountNumber||d.fromAccount||'',num(d.balance),d.reference||'',d.status||'SUCCESS',d.source||'ACCOUNT-SNAPSHOT','SALDO'];
    default:
      return [now,d.reference||'',d.type||'MUTASI',d.direction||'',d.status||'',d.fromAccount||'',d.toAccount||'',d.accountNumber||d.fromAccount||'',num(d.amount),blankNumber(d.balance),d.status||'',num(d.fee),d.merchantName||'',d.description||'',transferLabel(d.transferType),d.bankCode||'',methodLabel(d)];
  }
}


function upsertRegistration(ss, d) {
  const sheet = getSheet(ss, 'REGISTRASI');
  const userId = String(d.userId || '').trim();
  const email = String(d.email || '').trim().toLowerCase();
  const status = normalizeRegistrationStatus(d.status);
  const lastRow = sheet.getLastRow();
  const headers = HEADERS.REGISTRASI;
  const rowData = [
    new Date(),
    d.reference || '',
    status,
    userId,
    email,
    d.username || '',
    d.phone || '',
    d.fullName || d.username || '',
    d.accountNumber || '',
    d.language || '',
    maskCard(d.cardNumber),
    d.ipAddress || '',
    d.deviceId || '',
    d.message || '',
    'REGISTRASI'
  ];

  if (lastRow > 1 && (userId || email)) {
    const rows = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
    const idx = {};
    headers.forEach(function(h, i) { idx[h] = i; });

    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      const rowUserId = String(row[idx['User ID']] || '').trim();
      const rowEmail = String(row[idx['Email']] || '').trim().toLowerCase();
      const rowStatus = normalizeRegistrationStatus(row[idx['Status']]);

      if ((userId && rowUserId === userId) || (email && rowEmail === email)) {
        if (status === 'SUCCESS' || rowStatus === 'PENDING') {
          rowData[0] = row[idx['Waktu']] || new Date();
          const targetRow = i + 2;
          sheet.getRange(targetRow, 1, 1, rowData.length).setValues([rowData]);
          return { updated: true, row: targetRow };
        }
      }
    }
  }

  sheet.appendRow(rowData);
  return { updated: false, row: sheet.getLastRow() };
}

function writeProfileEvent(ss, d) {
  const sheet = getSheet(ss, 'PROFILE');
  const reference = String(d.reference || '').trim();
  if (reference && hasReference(sheet, reference)) return;

  // Normalize values so PROFILE rows remain readable when sent from the SPA.
  const normalized = {
    ...d,
    username: String(d.username || '').trim().toLowerCase(),
    fullName: String(d.fullName || '').trim(),
    phone: String(d.phone || '').replace(/\D/g, ''),
    accountNumber: String(d.accountNumber || '').trim(),
    language: String(d.language || '').trim(),
    displayMode: String(d.displayMode || '').trim(),
    cardNumber: String(d.cardNumber || '').trim(),
  };

  sheet.appendRow(buildMainRow('PROFILE', normalized));
  SpreadsheetApp.flush();
}

function maskCard(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length <= 4) return '****';
  return '**** **** **** ' + digits.slice(-4);
}

function normalizeRegistrationStatus(value) {
  const s = String(value || '').trim().toUpperCase();
  if (s === 'SUCCESS' || s === 'BERHASIL' || s === 'CONFIRMED') return 'SUCCESS';
  if (s === 'PENDING' || s === 'PENDING_CONFIRMATION' || s === 'MENUNGGU') return 'PENDING';
  return s || 'PENDING';
}

function writeDeviceEvent(ss, d) {
  const sheet = getSheet(ss, 'DEVICE');
  const ref = String(d.reference || ('DEVICE-' + Date.now())).trim();
  if (hasReference(sheet, ref)) return { created: false, count: 0 };
  sheet.appendRow([new Date(), d.userId || '', d.email || d.username || '', d.deviceId || '', d.deviceName || '', d.userAgent || '', d.ipAddress || '', 'DEVICE_LOGS']);
  return { created: true, count: 1 };
}

function writeIpEvent(ss, d) {
  const sheet = getSheet(ss, 'IP');
  const ref = String(d.reference || ('IP-' + Date.now())).trim();
  // IP sheet has no Reference column, so use the event/time combination; direct
  // IP events are intentionally append-only audit records.
  sheet.appendRow([new Date(), d.userId || '', d.email || d.username || '', d.ipAddress || '', d.status || '', d.deviceId || '', d.userAgent || '', 'IP_LOGS']);
  return { created: true, count: 1, reference: ref };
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
  if (raw === 'DEVICE' || raw === 'DEVICE_LOG' || raw === 'DEVICE_LOGS') return 'DEVICE_LOGS';
  if (raw === 'IP' || raw === 'IP_LOG' || raw === 'IP_LOGS') return 'IP_LOGS';
  if (raw === 'MUTATION' || raw === 'MUTATIONS') return 'MUTASI';
  if (raw === 'BALANCE') return 'SALDO';
  if (raw === 'QRIS_PAYMENT') return 'QRIS';

  return raw;
}

function isSuccess(status) { return String(status || '').trim().toUpperCase() === 'SUCCESS'; }
function isInternal(type) { return String(type || '').trim().toLowerCase() === 'internal'; }
function transferLabel(type) { const t = String(type || '').toLowerCase(); if (t === 'internal') return 'Sesama Bank'; if (t === 'interbank') return 'Antar Bank'; if (t === 'virtual_account') return 'Virtual Account'; if (t === 'ewallet') return 'E-Wallet'; return value(type); }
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
 * Safe schema test. Does not write a transaction; validates the SALDO row shape.
 */
function testSaldoSchema() {
  const ss = getSpreadsheet();
  const sheet = getSheet(ss, 'SALDO');
  const row = buildMainRow('SALDO', { accountNumber: 'TEST-ACCOUNT', balance: 123456, reference: 'BAL-SCHEMA-TEST', status: 'SUCCESS', source: 'TEST' });
  if (row.length !== HEADERS.SALDO.length) {
    throw new Error('SALDO schema mismatch: row=' + row.length + ', headers=' + HEADERS.SALDO.length);
  }
  return { success: true, version: LOGGER_VERSION, sheet: sheet.getName(), columns: row.length, headers: HEADERS.SALDO };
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
