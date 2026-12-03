// methodB.js: "Koki Pose" (Metode B)
// Titik bahu kiri (11) dan kanan (12) dari MediaPipe diubah jadi SATU angka per frame.
// Metode ini berdiri sendiri: tidak memakai apa pun dari Metode A.

import {
  FilesetResolver,
  PoseLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODEL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

const LEFT = 11;
const RIGHT = 12;
const MIN_VISIBILITY = 0.5; // di bawah ini, bahu dianggap kurang terlihat
const REF_FRAMES = 15;      // jumlah frame untuk menentukan lebar bahu acuan
const MAX_GAP_S = 2;        // sama dengan maxGapS di signal.js

export async function createMethodB() {
  const vision = await FilesetResolver.forVisionTasks(WASM);

  const make = (delegate) =>
    PoseLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL, delegate },
      runningMode: "VIDEO",
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });

  // GPU lebih cepat, tapi tidak selalu tersedia. Kalau gagal, pakai CPU.
  let landmarker;
  try {
    landmarker = await make("GPU");
  } catch (e) {
    landmarker = await make("CPU");
  }

  let lastMs = -1;
  let widths = [];     // sampel lebar bahu saat awal
  let refWidth = null; // lebar bahu acuan (TETAP)
  let lastOkT = null;

  function resetRef() {
    widths = [];
    refWidth = null;
  }

  return {
    name: "B (Pose)",

    // Mengembalikan { ok, value, points, quality, reason, transient }
    // value = tinggi bahu (naik = positif), dibagi lebar bahu acuan.
    process(video, t) {
      if (!video.videoWidth || !video.videoHeight) {
        return { ok: false, reason: "Menunggu frame video" };
      }
      // MediaPipe butuh waktu (milidetik) yang selalu bertambah.
      let ms = Math.round(t * 1000);
      if (ms <= lastMs) ms = lastMs + 1;
      lastMs = ms;

      const result = landmarker.detectForVideo(video, ms);
      const lm = result.landmarks && result.landmarks[0];
      if (!lm) return { ok: false, reason: "Tubuh belum terdeteksi" };

      const a = lm[LEFT];
      const b = lm[RIGHT];
      const quality = Math.min(a.visibility ?? 1, b.visibility ?? 1);
      if (quality < MIN_VISIBILITY) {
        return { ok: false, reason: "Bahu kurang terlihat", points: [a, b], quality };
      }

      // Koordinat MediaPipe 0..1 -> piksel, supaya jarak tidak miring.
      const W = video.videoWidth;
      const H = video.videoHeight;
      const width = Math.hypot((a.x - b.x) * W, (a.y - b.y) * H);
      if (width < 1) return { ok: false, reason: "Bahu terlalu berdekatan" };

      // Data lama terputus: tentukan acuan baru.
      if (lastOkT !== null && t - lastOkT > MAX_GAP_S) resetRef();
      lastOkT = t;

      if (refWidth === null) {
        widths.push(width);
        if (widths.length < REF_FRAMES) {
          return { ok: false, transient: true, reason: "Kalibrasi lebar bahu, duduk tenang", points: [a, b], quality };
        }
        widths.sort((p, q) => p - q);
        refWidth = widths[Math.floor(widths.length / 2)]; // median
      }

      const yMean = ((a.y + b.y) / 2) * H; // di layar, makin ke bawah makin besar
      const value = -yMean / refWidth;     // dibalik: bahu naik = nilai naik

      return { ok: true, value, points: [a, b], quality };
    },

    reset: resetRef,

    close() {
      landmarker.close();
    },
  };
}