# Google Apps Script -> Google Sheets (v8.3)

Error yang sebelumnya muncul:

`TypeError: Cannot read properties of null (reading 'getSheetByName')`

terjadi karena Web App Apps Script berjalan sebagai deployment dan tidak memiliki
spreadsheet "aktif". Karena itu logger sekarang **wajib** memakai
`SpreadsheetApp.openById()` melalui Script Property `SPREADSHEET_ID`.

## 1. Siapkan Google Spreadsheet

Buat/pilih spreadsheet tujuan. Dari URL:

`https://docs.google.com/spreadsheets/d/SPREADSHEET_ID/edit`

ambil bagian `SPREADSHEET_ID`.

## 2. Masukkan SPREADSHEET_ID ke Apps Script

Buka project Apps Script yang berisi `Code.gs` ini.

**Project Settings -> Script Properties -> Add script property**

- Property: `SPREADSHEET_ID`
- Value: ID spreadsheet tujuan

Simpan.

> Jangan memasukkan URL lengkap spreadsheet. Hanya ID-nya.

## 3. Deploy sebagai Web App

Pilih:

**Deploy -> New deployment -> Web app**

- Execute as: **Me**
- Who has access: **Anyone** (atau kebijakan akses yang sesuai)

Setelah deploy, salin URL `/exec`.

## 4. Tes Apps Script

Buka URL `/exec` di browser.

Jika konfigurasi benar, respons minimal akan berisi:

`"success":true` dan `"status":"configured"`

Jika masih `needs_spreadsheet_id`, Script Property belum terpasang pada project/deployment yang benar.

## 5. Hubungkan Netlify

Di Netlify, buka:

**Site configuration -> Environment variables**

Tambahkan:

- Name: `GOOGLE_SCRIPT_URL`
- Value: URL Web App `/exec` dari langkah 3

Contoh bentuk URL:

`https://script.google.com/macros/s/DEPLOYMENT_ID/exec`

Jangan isi dengan `GOOGLE_SCRIPT_URL=` di value.

Setelah mengubah environment variable, **deploy ulang** site agar function menggunakan konfigurasi baru.

## 6. Urutan yang benar

`Browser -> Netlify Function -> Google Apps Script /exec -> SpreadsheetApp.openById(SPREADSHEET_ID) -> Google Sheet`

Sheet berikut dibuat otomatis saat event pertama masuk:

- `REGISTRASI`
- `LOGIN`
- `TRANSFER`
- `QRIS`
- `MUTASI`

## 7. Data yang dicatat

### REGISTRASI

`timestamp | reference | status | userId | email | fullName | accountNumber | message | event`

Password tidak pernah dikirim ke Google Sheets.

### LOGIN

`timestamp | status | userId | username | accountNumber | deviceId | deviceName | ipAddress | userAgent | message | event`

Password tidak pernah dikirim ke Google Sheets. IP diambil di server Netlify.

## Catatan penting

Jika sebelumnya Netlify memakai URL Apps Script lama, jangan gunakan URL lama tersebut.
Versi package ini sengaja menghapus fallback URL lama agar deployment tidak diam-diam
mengirim data ke Apps Script yang salah.


### Password History

Versi 8.8 menambahkan sheet **Password History**. Sheet dibuat otomatis oleh `Code.gs` saat event `PASSWORD` pertama diterima. Kolomnya:
`Waktu, Reference, Action, Status, User ID, Email, IP Address, Message, Event`.

Password baru/lama, recovery token, dan JWT tidak pernah dicatat.


## v8.8.1 Password Logger Fix
Password events are accepted when `event` or `type` is `PASSWORD`, `PASSWORD_RESET_REQUEST`, `PASSWORD_RESET`, or `PASSWORD_CHANGE`. After editing Code.gs, create a new Web App deployment/version and keep using the `/exec` URL. A successful POST should return `success: true` and `event: PASSWORD`.


## PASSWORD events (v8.8.3)
The Web App accepts PASSWORD, PASSWORD_RESET_REQUEST, PASSWORD_RESET, and PASSWORD_CHANGE. After editing Code.gs, create/update the Web App deployment and test /exec. The /exec URL configured in Netlify must point to the current deployment.

Expected GET response:
`version: 8.8.3` and `status: online`.


## v8.8.7 - Fix untuk `Event tidak valid: PASSWORD`

Jika Netlify log menunjukkan:

`Forwarding payload: ... "event":"PASSWORD"...`

tetapi Google Apps Script membalas:

`"version":"8.8.5","error":"Event tidak valid: PASSWORD"`

maka **bukan payload Netlify yang salah**. Deployment Web App Google Apps Script masih menjalankan versi lama (8.8.5).

### Wajib lakukan setelah memakai paket ini

1. Buka project Google Apps Script yang terhubung ke Spreadsheet.
2. Ganti isi `Code.gs` dengan `google-apps-script/Code.gs` dari paket ini.
3. Pastikan `LOGGER_VERSION` menjadi `8.8.7`.
4. Pilih **Deploy -> Manage deployments**.
5. Edit deployment Web App yang dipakai Netlify, pilih **New version**, lalu deploy.
6. Jangan membuat URL baru jika tidak perlu; URL `/exec` deployment tetap digunakan.
7. Pastikan `GOOGLE_SCRIPT_URL` di Netlify menunjuk ke URL `/exec` deployment tersebut.
8. Setelah perubahan environment/deployment, deploy ulang site Netlify.
9. Buka URL `/exec` di browser. Respons harus menunjukkan:
   - `success: true`
   - `version: "8.8.7"`
   - `status: "online"`
10. Kirim ulang reset password. Log yang benar harus berakhir dengan respons Google Apps Script:
   - `success: true`
   - `event: "PASSWORD"`
   - `version: "8.8.7"`

### Tes tanpa menunggu reset password

Di Apps Script editor, jalankan fungsi `testPasswordEvent()`. Fungsi ini hanya
mencatat event audit `PASSWORD_RESET_REQUEST`; password, recovery token, dan JWT
tidak pernah dikirim atau disimpan.

### Penting

Jangan mengubah event menjadi `MUTASI`, `LOGIN`, atau `REGISTRASI` hanya untuk
menghindari error. Password audit harus tetap menggunakan event `PASSWORD` agar
masuk ke sheet `Password History`.
