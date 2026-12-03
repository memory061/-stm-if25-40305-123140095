// methodA.js: "Koki Klasik" (Metode A)
// Tanpa model pose. Alurnya:
//   1. gambar diubah jadi abu-abu kecil (lebar 320) supaya cepat
//   2. cari wajah (Haar cascade) lalu ambil kotak ROI bahu di bawahnya,
//      atau pakai ROI manual
//   3. tempel banyak "stiker" (sudut Shi-Tomasi) di dalam ROI
//   4. ikuti stiker antar-frame (Lucas-Kanade), buang yang tidak konsisten
//   5. median gerak vertikal semua stiker = gerak bahu, dijumlahkan jadi sinyal
// Metode ini berdiri sendiri: tidak memakai apa pun dari Metode B.

const OPENCV_URL = "https://docs.opencv.org/4.x/opencv.js";
const CASCADE_URL =
  "https://raw.githubusercontent.com/opencv/opencv/4.x/data/haarcascades/haarcascade_frontalface_default.xml";
const WORK_W = 320; // lebar gambar kerja (piksel)

export const FLOW_DEFAULTS = {
  maxCorners: 60,   // jumlah stiker maksimal
  quality: 0.02,    // rendah, supaya baju polos pun dapat titik
  minDistance: 6,   // jarak minimal antar-stiker (piksel)
  blockSize: 5,
  winSize: 15,      // jendela pencarian Lucas-Kanade
  maxLevel: 2,      // tingkat piramida
  fbMaxErr: 1.0,    // galat maju-mundur maksimal (piksel)
  minPoints: 12,    // stiker minimal sebelum dianggap hilang
};

// ---------- memuat OpenCV.js ----------
export function loadOpenCV() {
  return new Promise((resolve, reject) => {
    // Sebagian build OpenCV.js punya "then" yang mengembalikan dirinya sendiri.
    // Kalau di-await atau di-resolve, browser berputar tanpa henti (macet).
    // Karena itu: JANGAN await objeknya, cukup cek berkala lalu hapus "then".
    const waitReady = () => {
      const start = Date.now();
      const check = () => {
        const c = window.cv;
        if (c instanceof Promise) {
          c.then((m) => { window.cv = m; check(); }, reject);
        } else if (c && c.Mat) {
          if (typeof c.then === "function") delete c.then;
          resolve(c);
        } else if (Date.now() - start > 60000) {
          reject(new Error("OpenCV.js tidak siap setelah 60 detik"));
        } else {
          setTimeout(check, 100);
        }
      };
      check();
    };

    if (window.cv) return waitReady();
    const s = document.createElement("script");
    s.src = OPENCV_URL;
    s.async = true;
    s.onerror = () => reject(new Error("OpenCV.js gagal dimuat (cek koneksi internet)"));
    s.onload = waitReady;
    document.head.appendChild(s);
  });
}

async function loadCascade(cv) {
  try {
    const info = cv.FS_analyzePath("/face.xml");
    if (!info || !info.exists) {
      const res = await fetch(CASCADE_URL);
      if (!res.ok) throw new Error("file cascade wajah tidak bisa diunduh");
      const data = new Uint8Array(await res.arrayBuffer());
      cv.FS_createDataFile("/", "face.xml", data, true, false, false);
    }
  } catch (e) {
    // Jika FS_analyzePath belum tersedia atau gagal, coba unduh langsung
    const res = await fetch(CASCADE_URL);
    if (!res.ok) throw new Error("file cascade wajah tidak bisa diunduh");
    const data = new Uint8Array(await res.arrayBuffer());
    try { cv.FS_unlink("/face.xml"); } catch (_) {}
    cv.FS_createDataFile("/", "face.xml", data, true, false, false);
  }
  const c = new cv.CascadeClassifier();
  if (!c.load("face.xml")) throw new Error("cascade wajah gagal dibaca");
  return c;
}

// ---------- inti pelacak ----------
// Tidak tahu soal kamera atau kanvas: hanya menerima gambar abu-abu (cv.Mat)
// dan ROI dalam piksel {x, y, w, h}. Dipisah supaya mudah diuji.
export function createFlowTracker(cv, options = {}) {
  const o = { ...FLOW_DEFAULTS, ...options };
  const winSize = new cv.Size(o.winSize, o.winSize);
  const crit = new cv.TermCriteria(cv.TermCriteria_EPS | cv.TermCriteria_COUNT, 25, 0.01);
  let prev = null; // frame abu-abu sebelumnya
  let p0 = null;   // titik yang sedang diikuti (CV_32FC2)
  let cum = 0;     // gerak vertikal terkumpul (piksel kerja, ke bawah = positif)
  let framesSinceDetect = 0;
  let mask = null;
  let maskKey = "";

  const toPts = (m) => {
    const out = [];
    for (let i = 0; i < m.rows; i++) out.push({ x: m.data32F[2 * i], y: m.data32F[2 * i + 1] });
    return out;
  };
  const setPrev = (g) => {
    if (!prev) prev = new cv.Mat();
    g.copyTo(prev);
  };
  const setPoints = (m) => {
    if (p0) p0.delete();
    p0 = m;
  };

  function detect(gray, roi) {
    const key = [gray.cols, gray.rows, roi.x, roi.y, roi.w, roi.h].join(",");
    if (!mask || key !== maskKey) {
      if (mask) mask.delete();
      mask = cv.Mat.zeros(gray.rows, gray.cols, cv.CV_8UC1);
      cv.rectangle(
        mask,
        new cv.Point(roi.x, roi.y),
        new cv.Point(roi.x + roi.w, roi.y + roi.h),
        new cv.Scalar(255),
        -1
      );
      maskKey = key;
    }
    const corners = new cv.Mat();
    cv.goodFeaturesToTrack(gray, corners, o.maxCorners, o.quality, o.minDistance, mask, o.blockSize);
    framesSinceDetect = 0;
    return corners;
  }

  return {
    step(gray, roi) {
      if (!prev || !p0 || p0.rows < o.minPoints) {
        setPoints(detect(gray, roi));
        setPrev(gray);
        const enough = p0.rows >= o.minPoints;
        return {
          ok: false,
          transient: enough,
          reason: enough ? "Menyiapkan titik pelacakan" : "Tekstur bahu kurang jelas",
          pts: toPts(p0),
        };
      }

      const p1 = new cv.Mat(), st = new cv.Mat(), err = new cv.Mat();
      const back = new cv.Mat(), st2 = new cv.Mat(), err2 = new cv.Mat();
      cv.calcOpticalFlowPyrLK(prev, gray, p0, p1, st, err, winSize, o.maxLevel, crit);
      cv.calcOpticalFlowPyrLK(gray, prev, p1, back, st2, err2, winSize, o.maxLevel, crit);

      const dys = [];
      const keep = [];
      const margin = 4;
      for (let i = 0; i < p0.rows; i++) {
        if (!st.data[i] || !st2.data[i]) continue;
        const fb = Math.hypot(
          back.data32F[2 * i] - p0.data32F[2 * i],
          back.data32F[2 * i + 1] - p0.data32F[2 * i + 1]
        );
        if (fb > o.fbMaxErr) continue; // pemeriksaan maju-mundur
        const x = p1.data32F[2 * i];
        const y = p1.data32F[2 * i + 1];
        if (
          x < Math.max(0, roi.x - margin) ||
          y < Math.max(0, roi.y - margin) ||
          x >= Math.min(gray.cols, roi.x + roi.w + margin) ||
          y >= Math.min(gray.rows, roi.y + roi.h + margin)
        ) {
          continue;
        }
        dys.push(y - p0.data32F[2 * i + 1]);
        keep.push(x, y);
      }
      [p1, st, err, back, st2, err2].forEach((m) => m.delete());
      setPrev(gray);
      framesSinceDetect++;

      if (dys.length < o.minPoints) {
        setPoints(detect(gray, roi)); // stiker habis: tempel yang baru
        return { ok: false, transient: true, reason: "Titik hilang, mencari ulang", pts: toPts(p0) };
      }
      dys.sort((a, b) => a - b);
      cum += dys[Math.floor(dys.length / 2)]; // median, tahan terhadap titik liar

      // Segarkan titik secara berkala (tanpa mereset cum) agar stiker tidak menumpuk di satu sisi
      const needRefresh =
        dys.length < Math.max(o.minPoints, Math.floor(o.maxCorners * 0.45)) ||
        framesSinceDetect >= 150;
      if (needRefresh) {
        const fresh = detect(gray, roi);
        if (fresh.rows >= o.minPoints) {
          setPoints(fresh);
        } else {
          fresh.delete();
          setPoints(cv.matFromArray(keep.length / 2, 1, cv.CV_32FC2, keep));
        }
      } else {
        setPoints(cv.matFromArray(keep.length / 2, 1, cv.CV_32FC2, keep));
      }

      return { ok: true, cum, pts: toPts(p0), count: dys.length };
    },

    reset() {
      cum = 0;
      framesSinceDetect = 0;
      if (prev) { prev.delete(); prev = null; }
      if (p0) { p0.delete(); p0 = null; }
    },

    close() {
      this.reset();
      if (mask) { mask.delete(); mask = null; }
    },
  };
}

// ---------- Metode A lengkap ----------
// options.preprocess: "none" | "blur" | "clahe" (untuk eksperimen sebelum/sesudah)
export async function createMethodA(options = {}) {
  const cv = await loadOpenCV();
  const tracker = createFlowTracker(cv, options);
  let preprocess = options.preprocess || "clahe";

  let classifier = null;
  try {
    classifier = await loadCascade(cv);
  } catch (e) {
    console.warn("Deteksi wajah tidak tersedia:", e.message); // ROI manual tetap bisa
  }

  let canvas = null, ctx = null, rgba = null, gray = null, clahe = null;
  let ww = 0, wh = 0;
  let roiN = null; // ROI ternormalisasi {x, y, w, h}, nilai 0..1
  let isManual = false;
  let lastSearch = 0; // waktu terakhir mencari wajah

  function ensureSize(video) {
    const w = WORK_W;
    const h = Math.round((WORK_W * video.videoHeight) / video.videoWidth);
    if (w === ww && h === wh) return;
    ww = w; wh = h;
    canvas = document.createElement("canvas");
    canvas.width = ww; canvas.height = wh;
    ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (rgba) rgba.delete();
    if (gray) gray.delete();
    rgba = new cv.Mat(wh, ww, cv.CV_8UC4);
    gray = new cv.Mat();
    tracker.reset();
  }

  // Kotak bahu di bawah wajah.
  function roiFromFace(f) {
    const cx = f.x + f.width / 2;
    const x0 = Math.max(0, cx - 1.65 * f.width);
    const x1 = Math.min(ww - 1, cx + 1.65 * f.width);
    const y0 = Math.min(wh - 1, f.y + f.height * 1.2);
    const y1 = Math.min(wh - 1, f.y + f.height * 2.0);
    if (x1 - x0 < 20 || y1 - y0 < 10) return null;
    return { x: x0 / ww, y: y0 / wh, w: (x1 - x0) / ww, h: (y1 - y0) / wh };
  }

  return {
    name: "A (Klasik)",

    setPreprocess(mode) {
      if (mode === "none" || mode === "blur" || mode === "clahe") {
        preprocess = mode;
        tracker.reset();
      }
    },

    getPreprocess() {
      return preprocess;
    },

    // Mengembalikan { ok, value, points, roi, isManual, quality, reason, transient }
    process(video) {
      if (!video.videoWidth || !video.videoHeight) {
        return { ok: false, reason: "Menunggu frame video" };
      }
      ensureSize(video);
      ctx.drawImage(video, 0, 0, ww, wh);
      rgba.data.set(ctx.getImageData(0, 0, ww, wh).data);
      cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);

      if (preprocess === "blur") {
        cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
      } else if (preprocess === "clahe") {
        try {
          clahe = clahe || new cv.CLAHE(2.0, new cv.Size(8, 8));
          const tmp = new cv.Mat();
          clahe.apply(gray, tmp);
          tmp.copyTo(gray);
          tmp.delete();
        } catch (e) {
          // Sebagian build OpenCV.js tidak menyediakan CLAHE
          console.warn("CLAHE tidak tersedia, pindah ke blur:", e);
          preprocess = "blur";
          tracker.reset();
        }
      }

      if (!roiN) {
        if (!classifier) {
          return { ok: false, reason: "Deteksi wajah tidak tersedia. Pilih ROI manual." };
        }
        if (Date.now() - lastSearch < 700) {
          return { ok: false, reason: "Wajah belum terdeteksi" };
        }
        lastSearch = Date.now();
        const faces = new cv.RectVector();
        classifier.detectMultiScale(gray, faces, 1.1, 3, 0, new cv.Size(30, 30));
        let best = null;
        for (let i = 0; i < faces.size(); i++) {
          const f = faces.get(i);
          if (!best || f.width > best.width) best = f;
        }
        faces.delete();
        if (!best) return { ok: false, reason: "Wajah belum terdeteksi" };
        roiN = roiFromFace(best);
        isManual = false;
        if (!roiN) return { ok: false, reason: "Bahu di luar gambar. Mundur sedikit." };
        tracker.reset();
      }

      const roi = {
        x: Math.round(roiN.x * ww),
        y: Math.round(roiN.y * wh),
        w: Math.max(10, Math.round(roiN.w * ww)),
        h: Math.max(10, Math.round(roiN.h * wh)),
      };
      const r = tracker.step(gray, roi);
      const points = r.pts.map((p) => ({ x: p.x / ww, y: p.y / wh }));
      if (!r.ok) {
        return {
          ok: false,
          transient: r.transient,
          reason: r.reason,
          points,
          roi: roiN,
          isManual,
        };
      }

      // Dinormalisasi lebar ROI (sebanding dengan lebar wajah/bahu).
      // Dibalik: bahu naik = nilai naik.
      return {
        ok: true,
        value: -r.cum / roi.w,
        points,
        roi: roiN,
        isManual,
        quality: r.count,
      };
    },

    // ROI manual, koordinat ternormalisasi 0..1
    setManualROI(x, y, w, h) {
      const cx = Math.max(0, Math.min(0.95, x));
      const cy = Math.max(0, Math.min(0.95, y));
      const cw = Math.max(0.05, Math.min(1 - cx, w));
      const ch = Math.max(0.05, Math.min(1 - cy, h));
      roiN = { x: cx, y: cy, w: cw, h: ch };
      isManual = true;
      tracker.reset();
    },

    // Kembali ke ROI otomatis dari wajah
    resetROI() {
      roiN = null;
      isManual = false;
      tracker.reset();
    },

    reset() {
      tracker.reset();
    },

    close() {
      tracker.close();
      if (rgba) rgba.delete();
      if (gray) gray.delete();
      if (clahe) clahe.delete();
      if (classifier) classifier.delete();
    },
  };
}