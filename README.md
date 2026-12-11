# FB Downloader

Unduh video dan Reel Facebook publik lewat browser atau terminal. Perlu Node.js 22.1 atau lebih baru. Di folder proyek, jalankan `npm install` sekali.

## Versi web lokal

```bash
npm start
```

Buka `http://localhost:3000`. Masukkan URL lengkap atau ID video berupa angka, satu per baris, isi nama file jika diperlukan, lalu klik **Unduh**. Satu video menghasilkan MP4. Beberapa video menghasilkan satu ZIP.

Untuk langsung mengunduh satu video dengan nama otomatis, buka alamat seperti `http://localhost:3000/www.facebook.com/reel/123456789/` atau `http://localhost:3000/https://www.facebook.com/reel/123456789/`. Ganti bagian Facebook dengan link yang ingin diunduh. Tautan unduh ulang tersedia di halaman hasil sampai tab ditutup, dimuat ulang, atau unduhan baru dimulai.

## Versi terminal

```bash
npm run download
```

1. Masukkan URL lengkap atau ID video berupa angka, satu per baris. Tekan Enter di baris kosong setelah baris terakhir.
2. Isi nama file, misalnya `namaVideo`, lalu tekan Enter. Kosongkan untuk memakai nama berdasarkan tanggal dan jam.
3. Kalau linknya lebih dari satu, ketik `y` untuk satu ZIP atau `n` untuk menyimpan semua MP4 terpisah.

Hasilnya ada di `downloads/`. Satu video dinamai `namaVideo.mp4`. Beberapa video dinamai `namaVideo001.mp4`, `namaVideo002.mp4`, dan seterusnya, termasuk saat dikemas dalam `namaVideo.zip`. Kalau nama hasilnya sudah dipakai, terminal menambahkan akhiran seperti `-2`.

URL dan ID bisa dicampur dalam satu daftar. Misalnya:

```text
1134423309335584
https://www.facebook.com/cnn/videos/10155529876156509/
```

Di kedua versi, input yang gagal ditandai dengan nomor barisnya. Nomor video lain tetap mengikuti urutan input. Kalau semua input gagal, ZIP tidak dibuat.

Alat ini memakai fungsi `alldown()` dari [shaon-videos-downloader](https://github.com/shaonproject/shaon-videos-downloader). Paket mengirim link yang kamu masukkan ke layanan unduhan pihak ketiga. Ketersediaan video bergantung pada respons layanan itu dan Facebook.
# reelsku

## Deploy lewat GitHub ke Vercel

Impor repo ini di Vercel dengan **Root Directory** `./` dan **Framework Preset** `Other`. Folder `public/` berisi halaman web. Rute `/api/download` dijalankan oleh Vercel Function dan mengirim MP4 atau ZIP dalam respons yang sama. Konfigurasi di `vercel.json` juga mengarahkan tautan cepat Facebook ke halaman utama.

Setelah perubahan masuk ke branch GitHub yang terhubung ke Vercel, buka hasil deployment terbaru dan coba satu video, lalu beberapa video. Permintaan biasa ke `/api/download` menampilkan respons `405` dengan petunjuk memakai form. Itu menandakan rutenya sudah terpasang.
