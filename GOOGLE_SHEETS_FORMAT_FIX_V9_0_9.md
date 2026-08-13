# SIDIKBank v9.0.9 — Google Sheets Logger Format Fix

## Fixed
- SALDO now writes exactly 7 columns matching its header.
- Removed the legacy/default 17-column SALDO row that caused values to spill into H:L.
- Sheet header migration now preserves positional blank columns instead of compressing headers.
- Extra columns beyond the canonical schema are cleared.
- Logger data validation is cleared so legacy dropdown rules cannot reject writes.
- Added consistent date/number formatting, widths, frozen header, and wrapping.

## Important
Redeploy the updated `google-apps-script/Code.gs` as the same Web App `/exec` deployment (or create a new deployment and update `GOOGLE_SCRIPT_URL` if the URL changes). Run `createAllSheets()` once after deployment to normalize existing sheets.
