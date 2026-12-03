# Pelacak Napas dari Bahu

Nama: Memory Simanjuntak
NIM: 123140095

- **URL aplikasi:** [https://USERNAME.github.io/NAMA-REPO/03_respiratory_tracking/](https://memory061.github.io/-stm-if25-40305-123140095/03_respiratory_tracking/)
- **Video demo:** https://drive.google.com/file/d/1OscckgDCZV2GMlS0a2jno-q3csi8kN7y/view?usp=sharing

## Cara pakai
1. Buka URL, klik **Nyalakan kamera**, izinkan akses kamera.
2. Duduk tegak, kedua bahu terlihat, jarak sekitar 50–80 cm, cahaya merata.
3. Tunggu minimal 15 detik sampai angka napas muncul.
4. Pilih metode **A (Klasik)** atau **B (Pose)**.
5. Pada metode A, seret kotak di video jika ROI otomatis tidak pas di bahu.

## Cara menjalankan di laptop
Di dalam folder `03_respiratory_tracking`:

    python -m http.server 8000

Lalu buka http://localhost:8000. Perlu internet untuk mengunduh MediaPipe, OpenCV.js, dan model.

## Privasi
Frame video diproses di browser. Video tidak disimpan dan tidak diunggah.

## Rancangan Pipeline

```mermaid
flowchart TD
  C[Webcam + waktu tiap frame] --> P{Pilih metode}
  P -->|A| A1[Grayscale lebar 320] --> A2[ROI bahu: Haar wajah atau manual] --> A3[Titik Shi-Tomasi + Lucas-Kanade] --> A4[Median gerak vertikal, dijumlahkan, dibagi lebar ROI]
  P -->|B| B1[MediaPipe Pose: titik 11 dan 12] --> B2[Rata-rata tinggi bahu dibagi lebar bahu acuan]
  A4 --> S[Resample] --> D[Detrend] --> F[Band-pass 0,1-0,7 Hz] --> H[Penghalusan] --> E[FFT dan hitung puncak] --> O[Grafik, napas per menit, status]
```

## Parameter penting
| Parameter | Nilai |
|---|---|
| Jendela analisis | 30 detik |
| Data minimal | 15 detik |
| Laju resample | mengikuti FPS, dibatasi 4–10 Hz |
| Detrend (moving average) | 10 detik |
| Band-pass | 0,1–0,7 Hz (6–42 napas/menit) |
| Penghalusan | 3 sampel |
| Ambang keyakinan spektrum | rasio >= 3 |
| Pembaruan angka | tiap 2 detik, median 3 estimasi terakhir |
| Status "Belum yakin" | selisih FFT dan puncak > 3 |
| A: titik | maksimal 60, minimal 12, jendela LK 15, 2 tingkat piramida, galat maju-mundur 1 px |
| B: model | Pose Landmarker lite, visibility minimal 0,5, lebar acuan dari 15 frame |

## Sebelum vs sesudah preprocessing

### Metode B
| Preprocessing | FFT | Hitung puncak |
|---|---|---|
| Nonaktif | 14,7 | 28,1 |
| Aktif | 13,5 | 12,2 |

Satu percobaan; kedua gambar diambil berselang beberapa detik.

![B sebelum](image/B_sebelum.jpeg)
![B sesudah](image/B_sesudah.jpeg)

### Metode A
| Preprocessing | FFT | Hitung puncak |
|---|---|---|
| Nonaktif | 13,7 | 15,5 |
| Aktif | 14,0 | 14,6 |

![A sebelum](image/A_sebelum.jpeg)
![A sesudah](image/A_sesudah.jpeg)

## Uji mandiri (hitung manual 1 menit)
Angka aplikasi = rata-rata catatan selama 1 menit. Galat = |aplikasi - manual|.

| Napas | Metode | Manual | Aplikasi | Galat |
|---|---|---|---|---|
| Pelan | A | 11 | 12 | 1 |
| Pelan | B | 11 | 11 | 0 |
| Biasa | A | 19 | 12 | 7 |
| Biasa | B | 19 | 19 | 0 |
| Cepat | A | 26 | 25 | 1 |
| Cepat | B | 26 | 27 | 1 |

Rata-rata galat: A = 3 , B = 1

## Kesimpulan
- Metode terbaik: Metode B (pose MediaPipe) dengan galat 1
- Preprocessing terbaik: Aktif (Detrend + band-pass 0,1 - 0,7 Hz)
