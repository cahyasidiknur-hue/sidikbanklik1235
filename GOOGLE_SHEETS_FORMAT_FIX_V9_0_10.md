# SIDIKBank v9.0.10 — Google Sheets Logger + Schema Alignment

This build is based on the latest v9.0.9 package and keeps its Profile/Identity/PIN/transaction changes.

## Fixes
- `google-apps-script/Code.gs` updated to LOGGER_VERSION 9.0.10.
- Fixed duplicate `const device` declaration that could cause a JavaScript syntax error.
- SALDO always writes exactly 7 columns: Waktu, Nomor Rekening, Saldo, Reference, Status, Sumber, Event.
- Legacy spill columns H:L are removed from SALDO and other canonical sheets during schema repair.
- Header migration preserves recognized old fields and supports aliases such as `Nomor Telepon` -> `No. Telepon`.
- Legacy data-validation rules are cleared from logger sheets.
- Added `repairLoggerSheets()` for safe schema normalization.
- `createAllSheets()` now returns a normal object and reports created sheets.
- Added direct DEVICE_LOGS/IP_LOGS handling without routing them into Mutasi Bank.
- Account numbers in Saldo Rekening are formatted as text to avoid numeric/scientific formatting.
- Added `testSaldoSchema()` to validate that SALDO row length matches the canonical header length.

## Important deployment
1. Deploy only `google-apps-script/Code.gs` to the same Apps Script Web App project.
2. Keep the same `/exec` URL when creating a new deployment version.
3. Run `createAllSheets()` once.
4. Then run `repairLoggerSheets()` once to normalize existing sheets and remove legacy spill columns.
5. Do not deploy the historical `GoogleAppsScript_8.9.2_PATCH.gs` or `GoogleAppsScript_8.9.3_PIN.gs` as the main logger.

## Safety
- No password, PIN, token, OTP, or PIN hash is written to Google Sheets by the logger.
- Existing recognized audit/transaction rows are preserved during schema migration.


## v9.0.11 — Profile Save + Google Sheets
- Memperbaiki `update is not a function` pada halaman Profil dengan API resmi `updateUser()` dari `@netlify/identity`.
- Menyimpan `full_name`, username, phone, language, display mode, dan nomor kartu di metadata Identity.
- Event `PROFILE` tetap dikirim ke Google Sheets setelah penyimpanan berhasil.
- Google Sheets menormalkan data PROFILE dan hanya menyimpan nomor kartu dalam bentuk masked (4 digit terakhir).
