# SIDIKBank v9 — Netlify Identity Admin 401 Fix

## Masalah yang diperbaiki

Diagnostic sebelumnya menunjukkan:

- `getUser()` berhasil / Identity tersedia.
- `admin.listUsers()` gagal `401`.
- `URL` tersedia.
- `DEPLOY_PRIME_URL` dan `NETLIFY_SITE_ID` tidak tersedia.

`NETLIFY_SITE_ID` bukan variabel runtime yang perlu dipakai untuk Functions. Netlify menyediakan `SITE_ID` sebagai read-only runtime variable. Lebih penting lagi, operasi Identity admin menggunakan short-lived admin context yang disediakan oleh runtime Function.

Patch ini mempertahankan `@netlify/identity` sebagai jalur utama, tetapi menambahkan fallback yang membaca:

`context.clientContext.identity.url`
`context.clientContext.identity.token`

Fallback tersebut digunakan hanya ketika operasi `admin.*` menerima 401/403.

## File utama yang berubah

- `netlify/functions/identity-admin.mts`
  - helper admin Identity yang aman
  - fallback HTTP ke `/admin/users`
  - token tidak pernah dikirim ke browser dan tidak pernah ditulis ke log
- `netlify/functions/auth-diagnostic.mts`
  - menerima `context`
  - memeriksa runtime admin context tanpa membocorkan token
  - memeriksa `SITE_ID`
- `netlify/functions/login.mts`
  - username/nomor HP memakai helper admin
- `netlify/functions/register.mts`
  - duplicate username/phone/email memakai helper admin
- `netlify/functions/resolve-login-identifier.mts`
  - resolusi username/nomor HP memakai helper admin
- `netlify/functions/reset-password.mts`
  - update password memakai helper admin
- `netlify/functions/transaction-pin.mts`
  - update PIN memakai helper admin

## Deployment

1. Extract ZIP.
2. Upload/push seluruh project ke repository yang terhubung dengan Netlify.
3. Pastikan **Project configuration → Identity → Enable Identity** sudah aktif.
4. Pastikan **Registration** sesuai kebutuhan aplikasi, biasanya `Open`.
5. Pastikan `GOOGLE_SCRIPT_URL` tetap tersedia pada Functions scope jika Google Sheets logger digunakan.
6. `TRANSACTION_PIN_PEPPER` tidak lagi wajib untuk PIN baru. Variable tersebut hanya diperlukan jika masih ada PIN lama dengan format hash `scrypt$...` dari versi sebelumnya.
7. Deploy ulang. Perubahan environment variable Netlify baru berlaku setelah deploy baru.
8. Buka endpoint:
   `/.netlify/functions/auth-diagnostic`

## Diagnostic yang benar

Setelah deploy, hasil penting yang diharapkan:

- `identity.available: true`
- `adminRuntime.available: true`
- `adminRuntime.urlPresent: true`
- `adminRuntime.tokenPresent: true`
- `identity.adminError` tidak ada
- `identity.userCount` berisi jumlah user Identity

`tokenPresent` hanya boolean. Nilai token tidak pernah dikembalikan.

Jika `adminRuntime.available` tetap `false`, masalahnya berada pada runtime/deployment Netlify, bukan pada login UI. Pastikan fungsi benar-benar dideploy sebagai Netlify Function dan Identity aktif pada site tersebut.

## Catatan keamanan

Jangan menambahkan `NETLIFY_IDENTITY_TOKEN`, admin token, JWT, atau credential Identity ke:

- source code
- `netlify.toml`
- `.env` yang di-commit
- browser/client bundle
- Google Sheets
- log Function

Netlify menyediakan admin context secara singkat kepada Function. Patch ini hanya menggunakan token tersebut di server untuk request admin Identity.

## Mengapa patch ini diperlukan

`@netlify/identity` memang mendukung `admin.listUsers()` dan `admin.updateUser()` di Netlify Functions. Namun diagnostic menunjukkan jalur admin library pada deployment saat ini mendapat `401`, sementara session user biasa masih dapat dibaca. Fallback memakai admin context Function memisahkan dua masalah tersebut: session user dan authorization admin tidak lagi dianggap sebagai hal yang sama.
