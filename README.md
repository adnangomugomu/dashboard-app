# ADNANDEV-APP

Aplikasi desktop Linux untuk mengelola dan menjalankan semua service projek
kamu dari satu layar. Tidak perlu lagi buka banyak tab terminal dan mengetik
`npm run dev` satu per satu.

![Beranda](docs/home.png)

![Command Linux](docs/commands.png)

![Monitoring Sistem](docs/monitor.png)

![Halaman projek](docs/screenshot.png)

![Swipe untuk memunculkan aksi projek](docs/swipe.png)

## Fitur

- **Menu tetap di sidebar**
  - **Command Linux** — simpan command Linux milikmu sendiri (nama + command),
    lalu jalankan kapan saja. Cocok untuk membuka AVD, wipe data AVD, dan
    command rutin lainnya. Setiap command bisa diberi ikon agar mudah dikenali.
    Ada juga kolom untuk menjalankan command cepat tanpa menyimpan.
  - **Monitoring Sistem** — `btop` berjalan otomatis saat aplikasi dibuka dan
    terus hidup sampai aplikasi ditutup. Terminal interaktif langsung di dalam
    aplikasi.
  - **Manajemen Database** — simpan koneksi MySQL/MariaDB dan PostgreSQL (lewat
    SSH atau langsung host:port), catat akun per koneksi, atur hak akses per
    database, ganti password langsung ke server, dan sinkron akun dari server.
  - **Jadwal Shutdown** — pilih jam dan menit untuk mematikan PC otomatis.
    Jadwal berjalan sekali, lalu direset saat PC dinyalakan kembali.
- **Halaman Beranda** — klik logo AdnanDev untuk kembali ke Beranda. Menampilkan
  total projek, total service, jumlah service berjalan, dan jumlah error.
- **Ikon per service** — pilih ikon (globe, server, database, API, docker, dll)
  lewat grid di form service. Ikon tampil di kartu dengan badge status kecil.
- **Restart per service** — satu klik untuk stop lalu run ulang otomatis,
  tanpa perlu klik Stop kemudian Run manual.
- **Aksi projek ala Android** — tombol **Edit** dan **Hapus** tidak selalu tampil.
  Geser item projek ke kiri (swipe) untuk memunculkan dua kotak aksi besar.
- **Pindah service antar projek** — tarik (drag) kartu service lalu lepas di
  projek tujuan pada sidebar. Service berpindah tanpa perlu hapus dan buat ulang.
- **Link service bisa diklik** — setiap service bisa punya link (mis. `http://localhost:3000`)
  yang langsung terbuka di browser default saat diklik.
- Kelola banyak **Projek**, masing-masing berisi banyak **Service**
  (Frontend, Backend, API, Storage, dll).
- Tiap service punya **folder**, **command**, dan **port** sendiri.
- Klik **Run** / **Stop** per service.
- **Run All** / **Stop All** untuk seluruh service dalam satu projek.
- Status realtime: `Running` / `Stopped` / `Error`.
- **Log realtime** per service (stdout + stderr), tanpa tercampur.
- Stop mematikan **seluruh process tree** — tidak ada proses `npm`/`node`
  yang tertinggal.
- Konfigurasi tersimpan otomatis ke file JSON.
- **Hidup di system tray** — tombol close hanya menyembunyikan window; service
  dan monitoring tetap berjalan. Buka lagi lewat ikon tray (atau shortcut app),
  dan pilih **Keluar** di menu tray untuk benar-benar menutup aplikasi.
- Semua service berhenti otomatis saat aplikasi benar-benar ditutup (Keluar).

## Menjalankan (mode development)

Butuh Node.js 18+ dan `btop` untuk fitur Monitoring Sistem:

```bash
sudo apt install btop
```

```bash
npm install
npm start
```

## Build AppImage (aplikasi siap pakai)

```bash
npm run build:appimage
```

Setiap kali build, **versi patch otomatis naik**:

```
1.0.0 → 1.0.1 → 1.0.2 → ...
```

Hasilnya:

```
dist/ADNANDEV-APP-1.0.1.AppImage
```

Jadikan executable lalu jalankan:

```bash
chmod +x dist/ADNANDEV-APP-1.0.1.AppImage
./dist/ADNANDEV-APP-1.0.1.AppImage
```

> Build AppImage memakai runtime statis (`type2-runtime` 20251108, FUSE 3) sehingga
> tidak membutuhkan `libfuse2`. Pastikan `fuse3` terpasang (default di distro modern).
> Kalau FUSE tidak tersedia, jalankan dengan `--appimage-extract-and-run`.

### Mengatur versi major/minor

Versi patch diurus otomatis. Versi build disimpan di `.env` (tidak dilacak git),
jadi build tidak mengubah `package.json` maupun mengotori commit.

Kalau ingin menaikkan angka depan (major/minor), ubah `APP_VERSION` di `.env`,
contoh dari `1.0.1` menjadi `1.2.0`. Build berikutnya memakai `1.2.0` apa adanya,
lalu build-build setelahnya otomatis menjadi `1.2.1`, `1.2.2`, dst. State build
terakhir ada di `LAST_BUILD_VERSION` pada file yang sama. Versi yang sedang
berjalan tampil di sidebar aplikasi.

## Cara pakai

1. Buka aplikasi — kamu akan melihat **Beranda** berisi ringkasan semua projek.
2. Klik **+ Tambah Projek**, isi nama (contoh: `Sistem Gudang`).
3. Buka projek (klik dari daftar di Beranda atau sidebar), klik **+ Service**.
4. Isi:
   - **Nama** → `Frontend`
   - **Ikon** → pilih dari grid (opsional)
   - **Folder** → path folder service (bisa lewat tombol **Pilih…**)
   - **Command** → `npm run dev`, `npm run start:dev`, dll
   - **Port** → opsional, contoh `3000`
   - **Link** → opsional, contoh `http://localhost:3000` (bisa diklik di kartu service)
5. Ulangi untuk `Backend`, `API`, `Storage`, dst.
6. Klik **▶ Run** untuk menjalankan, **↻ Restart** untuk restart, **■ Stop** untuk menghentikan.
7. Klik service untuk melihat log-nya di panel bawah.
8. Klik **logo** kapan saja untuk kembali ke Beranda.
9. Untuk memindahkan service ke projek lain, **tarik kartu service** lalu lepas
   di nama projek tujuan pada sidebar.

## Contoh command AVD

Di menu **Command Linux** → **+ Tambah Command**:

| Nama | Command |
|---|---|
| Buka AVD Pixel 7 | `emulator -avd Pixel_7_API_34` |
| Wipe data AVD Pixel 7 | `emulator -avd Pixel_7_API_34 -wipe-data` |

Sesuaikan `Pixel_7_API_34` dengan nama AVD kamu (`emulator -list-avds`).

## Manajemen Database

Menu **Manajemen Database** dipakai untuk mengelola akun database di banyak
server. Alurnya:

1. Klik ikon **+** di panel **Koneksi** (kiri), pilih jenis database
   (MySQL/MariaDB atau PostgreSQL), lalu pilih mode koneksi:
   - **Lewat SSH** — aplikasi menjalankan client `mysql`/`psql` di server lewat
     `ssh`. Butuh **SSH key** yang sudah aktif (mode `BatchMode`, tanpa prompt
     password) dan client database terpasang di server.
   - **Langsung host:port** — aplikasi terhubung memakai driver `mysql2` / `pg`.
     Port database harus bisa diakses dari mesin ini.
2. Isi **user admin** dan password admin. Password disimpan terenkripsi
   (safeStorage/keyring OS), tidak pernah ditulis ke log.
3. Klik **+ Akun** untuk membuat akun: username, host (MySQL), password
   (bisa **Generate**), dan hak akses per database (nama database dipilih
   langsung dari daftar database di server).
4. Tombol **Sinkron** mengimpor daftar user yang sudah ada di server sekaligus
   memperbarui **Akses di server**: daftar database dan privilege yang benar-benar
   dimiliki tiap user (MySQL: `SHOW GRANTS`; PostgreSQL: CONNECT/TEMP serta
   SELECT/INSERT/UPDATE/DELETE per database). Informasi ini hanya untuk dilihat —
   perubahan akses tetap dilakukan lewat Edit akun, bukan otomatis dari hasil
   sinkron. Password user hasil sinkron tidak ikut terbaca; set ulang lewat
   **Reset Password** bila perlu disimpan.
5. Tombol **Reset Password** mengeksekusi `ALTER USER`/`ALTER ROLE` langsung ke
   server. Password baru hanya terlihat di form saat diketik/di-generate —
   setelah disimpan, password **tidak bisa dilihat atau disalin lagi** dari
   aplikasi. Salin dulu sebelum menyimpan bila perlu dipasang di `.env` aplikasi.

Di detail koneksi, daftar **Database di server** ditampilkan sebagai chip untuk
koneksi yang sedang dipilih. Tombol **↻** memuat ulang daftar tersebut (mis.
setelah membuat database baru di server).

Urutan koneksi bisa diatur dengan **drag & drop** pada panel Koneksi; urutannya
disimpan otomatis dan dipakai lagi saat aplikasi dibuka.

Keamanan penyimpanan:

- Password admin dan password akun disimpan **terenkripsi** memakai
  `safeStorage` Electron (keyring OS: gnome-keyring/KWallet). Renderer tidak
  pernah menerima nilai terenkripsi maupun plaintext-nya.
- File konfigurasi dan backup dibuat dengan izin `0600` (hanya pemilik), folder
  `0700`. Jika keyring OS tidak aktif, aplikasi menampilkan peringatan dan
  **menolak menyimpan password** (tidak jatuh ke penyimpanan base64).
- Password akun yang tersimpan tidak memiliki jalur baca sama sekali. Tombol
  **Salin** hanya menyalin isi form sebelum disimpan, bukan password tersimpan.
  Untuk mengganti, gunakan **Reset Password**.
- Backup konfigurasi tetap memuat ciphertext; saat di-restore di mesin lain
  password perlu diisi ulang karena kunci terikat ke keyring mesin asal.

Catatan:

- Setiap kali akun disimpan, hak akses di database yang bersangkutan dianggap
  sumber kebenaran: grant lama dicabut lalu diterapkan ulang sesuai level yang
  dipilih. Grant manual di luar aplikasi pada database itu bisa ikut tercabut.
- Menghapus akun dari aplikasi juga menjalankan `DROP USER` / `DROP ROLE` di
  server. Akun yang masih memiliki objek (mis. pemilik tabel di PostgreSQL)
  akan ditolak server dan pesan errornya ditampilkan.

## Lokasi konfigurasi & backup

Konfigurasi utama:

```
~/.config/ADNANDEV-APP/config.json
```

Backup otomatis (dibuat setiap ada perubahan, maksimal 20 file terakhir):

```
~/.config/ADNANDEV-APP/backups/config-<tanggal>-<jam>.json
```

Selain itu ada tombol **Backup** dan **Restore** di sidebar untuk menyimpan /
memulihkan konfigurasi secara manual ke file JSON pilihanmu.

## Catatan teknis

- Command dijalankan lewat shell di folder service (`/bin/sh -c "<command>"`).
- Proses dijalankan sebagai process group sendiri, sehingga **Stop** bisa
  mematikan parent + child process sekaligus.
- **Monitoring Sistem** memakai `node-pty` (PTY asli) + `xterm.js`, jadi `btop`
  tetap interaktif. Proses `btop` ikut dimatikan saat aplikasi ditutup.
- **Command Linux** berjalan sebagai proses terpisah; output di-stream ke panel
  bawah. Hanya satu command berjalan dalam satu waktu.
- Status & PID bersifat runtime (tidak disimpan permanen).
- Port hanya label/info; pengecekan konflik port belum termasuk.

## Struktur projek

```
electron/
  main.cjs            # main process, IPC, window
  preload.cjs         # bridge aman ke renderer
  store.cjs           # penyimpanan JSON projek & service
  process-manager.cjs # spawn, kill process tree, log, status
  command-runner.cjs  # menjalankan command Linux
  monitor.cjs         # PTY btop (node-pty)
src/
  index.html
  styles.css
  app.js              # UI + interaksi
  vendor/             # xterm.js + addon-fit (lokal)
assets/
  logo-original.png   # wordmark AdnanDev (dari logo asli)
  icon.png            # ikon aplikasi (huruf A dari logo)
scripts/
  prepare-version.cjs # auto-increment versi patch (disimpan di .env)
  build.cjs           # build electron-builder dengan versi dari .env
logo-line.webp        # file logo sumber
PRD.md
```

File database:

```
electron/
  db-manager.cjs      # eksekusi SQL MySQL/PostgreSQL (SSH atau driver)
  db-crypto.cjs       # enkripsi password (safeStorage)
```
