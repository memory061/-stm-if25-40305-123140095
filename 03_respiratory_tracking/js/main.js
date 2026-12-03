// main.js: "manajer"
// Menyambungkan semua pekerja:
// kamera -> Metode A (Klasik) atau Metode B (Pose) -> sinyal -> grafik dan angka napas.

import { startCamera, onFrame, friendlyError } from "./capture.js";
import { createMethodA } from "./methodA.js";
import { createMethodB } from "./methodB.js";
import { BreathAnalyzer } from "./signal.js";
import { drawChart } from "./chart.js";

const $ = (id) => document.getElementById(id);
const video = $("video");
const overlay = $("overlay");
const octx = overlay.getContext("2d");
const stage = $("stage");
const btn = $("startBtn");
const btnMethodA = $("btnMethodA");
const btnMethodB = $("btnMethodB");
const methodBadge = $("methodBadge");
const roiBar = $("roiBar");
const roiLabel = $("roiLabel");
const resetRoiBtn = $("resetRoiBtn");
const signalPreprocess = $("signalPreprocess");
const rateMode = $("rateMode");
const imgPreprocessField = $("imgPreprocessField");
const imgPreprocess = $("imgPreprocess");
const chartLegend = $("chartLegend");
const statusEl = $("status");
const rateEl = $("rate");
const info = $("info");
const debug = $("debug");
const chart = $("chart");

const WINDOW_S = 30;         // lebar grafik (detik)
const ANALYZE_EVERY_S = 0.5; // grafik diperbarui tiap 0,5 detik
const RATE_EVERY_S = 2;      // angka napas diperbarui tiap 2 detik

const analyzer = new BreathAnalyzer({ windowS: WINDOW_S, preprocess: true });

const trackers = { A: null, B: null };
let activeKey = "B";
let cameraStarted = false;
let switching = false;
let times = [];
let lastAnalyze = 0;
let lastRate = 0;
let recent = []; // beberapa estimasi terakhir, supaya angka tidak melompat-lompat

// State seret ROI manual untuk Metode A
let dragStart = null;
let dragNow = null;

function clamp(x, lo, hi) {
  return Math.min(Math.max(x, lo), hi);
}

function setStatus(text, isError = false) {
  statusEl.className = isError ? "status error" : "status";
  statusEl.textContent = text;
}

function median(a) {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
}

function resetTrackingState() {
  analyzer.reset();
  recent = [];
  lastRate = 0;
  lastAnalyze = 0;
  rateEl.textContent = "--";
  drawChart(chart, [], WINDOW_S);
}

function updateLegend() {
  if (signalPreprocess.value === "on") {
    chartLegend.innerHTML =
      '<span class="key muted"></span>Mentah (drift dibuang) ' +
      '<span class="key accent"></span>Bersih (band-pass 0,1–0,7 Hz + halus) ' +
      '· Naik = bahu naik · 30 detik terakhir';
  } else {
    chartLegend.innerHTML =
      '<span class="key warn"></span>Mentah tanpa filter (drift &amp; noise ikut terbaca) ' +
      '· Naik = bahu naik · 30 detik terakhir';
  }
}

function syncMethodUI() {
  const isA = activeKey === "A";
  btnMethodA.classList.toggle("active", isA);
  btnMethodB.classList.toggle("active", !isA);
  btnMethodA.setAttribute("aria-pressed", String(isA));
  btnMethodB.setAttribute("aria-pressed", String(!isA));
  methodBadge.textContent = isA ? "Metode A · Klasik" : "Metode B · Pose";
  roiBar.hidden = !isA;
  imgPreprocessField.hidden = !isA;
  stage.classList.toggle("can-drag", isA && cameraStarted);
}

async function ensureTracker(key) {
  if (trackers[key]) {
    trackers[key].reset();
    return trackers[key];
  }
  if (key === "B") {
    setStatus("Memuat model pose MediaPipe (Metode B)…");
    trackers.B = await createMethodB();
    return trackers.B;
  }
  setStatus("Memuat OpenCV.js & detektor wajah (Metode A)…");
  trackers.A = await createMethodA({ preprocess: imgPreprocess.value });
  return trackers.A;
}

async function selectMethod(key) {
  if (key === activeKey && trackers[key]) return;
  const prevKey = activeKey;
  activeKey = key;
  syncMethodUI();
  resetTrackingState();
  octx.clearRect(0, 0, overlay.width, overlay.height);

  if (!cameraStarted) {
    debug.textContent =
      "Metode " + key + ": sinyal -- · proses -- ms";
    return;
  }

  switching = true;
  try {
    await ensureTracker(key);
    setStatus("Mengumpulkan data awal dengan Metode " + key + "…");
  } catch (err) {
    console.error(err);
    setStatus("Metode " + key + " gagal dimuat: " + (err.message || err), true);
    activeKey = prevKey;
    syncMethodUI();
  } finally {
    switching = false;
  }
}

function drawOverlay(r) {
  octx.clearRect(0, 0, overlay.width, overlay.height);
  const W = overlay.width;
  const H = overlay.height;

  if (activeKey === "B" && r && r.points && r.points.length >= 2) {
    const p = r.points.map((q) => [q.x * W, q.y * H]);
    octx.strokeStyle = "#3fe0d0";
    octx.lineWidth = 2.5;
    octx.beginPath();
    octx.moveTo(p[0][0], p[0][1]);
    octx.lineTo(p[1][0], p[1][1]);
    octx.stroke();

    for (const [x, y] of p) {
      octx.beginPath();
      octx.arc(x, y, 7, 0, Math.PI * 2);
      octx.fillStyle = "#3fe0d0";
      octx.fill();
      octx.strokeStyle = "#ffffff";
      octx.lineWidth = 2;
      octx.stroke();
    }
    const mx = (p[0][0] + p[1][0]) / 2;
    const my = (p[0][1] + p[1][1]) / 2;
    octx.beginPath();
    octx.arc(mx, my, 4, 0, Math.PI * 2);
    octx.fillStyle = "#ffffff";
    octx.fill();
  } else if (activeKey === "A" && r) {
    if (r.roi) {
      const rx = r.roi.x * W;
      const ry = r.roi.y * H;
      const rw = r.roi.w * W;
      const rh = r.roi.h * H;
      octx.save();
      octx.strokeStyle = r.isManual ? "#ffd166" : "#3fe0d0";
      octx.lineWidth = 2;
      if (r.isManual) octx.setLineDash([6, 4]);
      octx.strokeRect(rx, ry, rw, rh);
      octx.restore();
    }
    if (r.points && r.points.length) {
      for (const q of r.points) {
        octx.beginPath();
        octx.arc(q.x * W, q.y * H, 3, 0, Math.PI * 2);
        octx.fillStyle = "#3fe0d0";
        octx.fill();
        octx.strokeStyle = "#0b181c";
        octx.lineWidth = 1;
        octx.stroke();
      }
    }
  }

  if (dragStart && dragNow && activeKey === "A") {
    const x = Math.min(dragStart.x, dragNow.x) * W;
    const y = Math.min(dragStart.y, dragNow.y) * H;
    const w = Math.abs(dragNow.x - dragStart.x) * W;
    const h = Math.abs(dragNow.y - dragStart.y) * H;
    octx.save();
    octx.strokeStyle = "#ffd166";
    octx.lineWidth = 2;
    octx.setLineDash([5, 4]);
    octx.strokeRect(x, y, w, h);
    octx.restore();
  }
}

function refresh(t, r, ms) {
  const a = analyzer.analyze();

  if (a.series) {
    if (a.preprocess) {
      drawChart(
        chart,
        [
          { t: a.series.t, v: a.series.detrended, color: "muted", width: 1.5 },
          { t: a.series.t, v: a.series.filtered, color: "accent", width: 2.5 },
        ],
        WINDOW_S
      );
    } else {
      drawChart(
        chart,
        [{ t: a.series.t, v: a.series.raw, color: "warn", width: 2 }],
        WINDOW_S
      );
    }
  }

  if (a.ready && t - lastRate >= RATE_EVERY_S) {
    lastRate = t;
    const chosen =
      rateMode.value === "peaks" && a.ratePeaks != null
        ? a.ratePeaks
        : a.rateFft;
    if (a.confident && chosen != null) {
      recent.push(chosen);
      if (recent.length > 3) recent.shift();
    }
    if (recent.length) rateEl.textContent = median(recent).toFixed(0);
  }

  if (activeKey === "A" && r && r.roi) {
    roiLabel.textContent = r.isManual
      ? "ROI: Manual · Seret kotak lain atau reset otomatis"
      : "ROI: Otomatis (deteksi wajah) · Seret kotak di video untuk atur manual";
  }

  if (!r.ok) {
    setStatus(r.reason + ". Pastikan kedua bahu terlihat di kamera.", !r.transient);
  } else if (!a.ready) {
    rateEl.textContent = "--";
    setStatus("Data belum cukup. Mengumpulkan " + a.dur.toFixed(0) + " dari " + a.minDataS + " detik…");
  } else if (!a.confident) {
    setStatus("Sinyal kurang jelas. Duduk lebih tenang dan pastikan bahu terlihat.", true);
  } else if (a.preprocess && a.ratePeaks != null && Math.abs(a.rateFft - a.ratePeaks) > 3) {
    setStatus("Belum yakin: FFT dan hitung puncak berbeda jauh.", true);
  } else if (a.lowFps) {
    setStatus("Laju napas terbaca. Catatan: FPS kamera rendah, akurasi bisa menurun.");
  } else {
    setStatus("Laju napas terbaca.");
  }

  const fmt = (x) => (x == null ? "--" : x.toFixed(1));
  debug.textContent =
    "Metode " + activeKey +
    ": sinyal " + (r.ok ? r.value.toFixed(3) : "--") +
    (activeKey === "A" && r.quality != null ? " (" + r.quality + " titik)" : "") +
    " · proses " + ms.toFixed(0) + " ms" +
    " · FFT " + fmt(a.rateFft) + " · puncak " + fmt(a.ratePeaks) +
    " · rasio " + fmt(a.ratio);
}

// Event listener kontrol UI
btnMethodA.addEventListener("click", () => selectMethod("A"));
btnMethodB.addEventListener("click", () => selectMethod("B"));

signalPreprocess.addEventListener("change", () => {
  analyzer.setPreprocess(signalPreprocess.value === "on");
  recent = [];
  lastRate = 0;
  updateLegend();
});

rateMode.addEventListener("change", () => {
  recent = [];
  lastRate = 0;
});

imgPreprocess.addEventListener("change", () => {
  if (trackers.A) {
    trackers.A.setPreprocess(imgPreprocess.value);
    resetTrackingState();
  }
});

resetRoiBtn.addEventListener("click", () => {
  if (trackers.A) {
    trackers.A.resetROI();
    resetTrackingState();
    setStatus("Mencari ulang wajah untuk menentukan ROI bahu…");
  }
});

// Interaksi seret kotak ROI manual pada overlay (kompensasi cermin CSS scaleX(-1))
function pointerToNorm(e) {
  const rect = overlay.getBoundingClientRect();
  return {
    x: clamp(1 - (e.clientX - rect.left) / rect.width, 0, 1),
    y: clamp((e.clientY - rect.top) / rect.height, 0, 1),
  };
}

overlay.addEventListener("pointerdown", (e) => {
  if (activeKey !== "A" || !cameraStarted || !trackers.A) return;
  dragStart = pointerToNorm(e);
  dragNow = dragStart;
  overlay.setPointerCapture(e.pointerId);
});

overlay.addEventListener("pointermove", (e) => {
  if (!dragStart) return;
  dragNow = pointerToNorm(e);
});

function finishDrag() {
  if (!dragStart || !dragNow) return;
  const x = Math.min(dragStart.x, dragNow.x);
  const y = Math.min(dragStart.y, dragNow.y);
  const w = Math.abs(dragNow.x - dragStart.x);
  const h = Math.abs(dragNow.y - dragStart.y);
  dragStart = null;
  dragNow = null;
  if (w >= 0.05 && h >= 0.04 && trackers.A) {
    trackers.A.setManualROI(x, y, w, h);
    resetTrackingState();
    setStatus("ROI manual diterapkan. Mengumpulkan data…");
  }
}

overlay.addEventListener("pointerup", finishDrag);
overlay.addEventListener("pointercancel", finishDrag);

btn.addEventListener("click", async () => {
  btn.disabled = true;
  setStatus("Meminta izin kamera…");
  try {
    await startCamera(video);
  } catch (err) {
    setStatus(friendlyError(err), true);
    btn.disabled = false;
    return;
  }

  // Samakan kotak video dan kanvas titik dengan bentuk gambar asli kamera,
  // supaya titik bahu tetap pas di ukuran 16:9 maupun 4:3.
  overlay.width = video.videoWidth;
  overlay.height = video.videoHeight;
  stage.style.aspectRatio = video.videoWidth + " / " + video.videoHeight;
  cameraStarted = true;
  syncMethodUI();

  setStatus("Kamera menyala. Menyiapkan Metode " + activeKey + "…");
  try {
    await ensureTracker(activeKey);
  } catch (err) {
    setStatus("Metode " + activeKey + " gagal dimuat: " + err.message, true);
    btn.disabled = false;
    cameraStarted = false;
    return;
  }
  setStatus("Data belum cukup.");

  onFrame(video, (t) => {
    if (switching) return;
    const method = trackers[activeKey];
    if (!method) return;

    times.push(t);
    if (times.length > 30) times.shift();
    if (times.length > 1) {
      const fps = (times.length - 1) / (times[times.length - 1] - times[0]);
      info.textContent =
        "Resolusi: " + video.videoWidth + "×" + video.videoHeight +
        " · FPS kamera: " + fps.toFixed(1);
    }

    const t0 = performance.now();
    let r;
    try {
      r = method.process(video, t);
    } catch (e) {
      // Tanpa ini, satu error menghentikan seluruh loop frame
      console.error("Metode " + activeKey + " error:", e);
      setStatus("Metode " + activeKey + " error: " + (e.message || e), true);
      return;
    }
    const ms = performance.now() - t0;

    drawOverlay(r);
    if (r.ok) analyzer.push(t, r.value);

    if (t - lastAnalyze >= ANALYZE_EVERY_S) {
      lastAnalyze = t;
      refresh(t, r, ms);
    }
  });
});

syncMethodUI();
updateLegend();