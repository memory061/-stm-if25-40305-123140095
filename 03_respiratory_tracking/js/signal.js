// signal.js: "tukang cuci sinyal"
// Masukan : pasangan (waktu, tinggi bahu) dari Metode A atau B.
// Keluaran: sinyal bersih + laju napas (napas per menit).
//
// Urutan cucian:
//   1. resample   : rapikan jarak waktu antar-sampel
//   2. detrend    : buang drift pelan (badan bergeser)
//   3. band-pass  : sisakan 0,1 sampai 0,7 Hz (rentang napas)
//   4. haluskan   : moving average kecil
//   5. estimasi   : FFT dan hitung puncak, lalu dibandingkan
//
// Semua angka di DEFAULTS adalah TITIK AWAL. Ujilah dan catat di README.

const DEFAULTS = {
  windowS: 30,        // panjang jendela analisis (detik)
  minDataS: 15,       // data minimal sebelum laju ditampilkan
  minFs: 4,           // laju resample terendah (Hz)
  maxFs: 10,          // laju resample tertinggi (Hz)
  detrendS: 10,       // lebar moving average untuk detrend (detik)
  bandLow: 0.1,       // Hz  (6 napas/menit)
  bandHigh: 0.7,      // Hz  (42 napas/menit)
  edgeTrimS: 1.5,     // buang ujung sinyal untuk kestabilan estimasi (detik)
  smoothN: 3,         // lebar penghalus (jumlah sampel)
  maxGapS: 2,         // celah data lebih lama dari ini: mulai ulang
  minPeakGapS: 1.4,   // jarak minimal antar-puncak (batas 0,7 Hz)
  confidentRatio: 3,  // puncak spektrum harus >= 3x rata-rata pita
  nfft: 2048,         // panjang FFT (zero-padding, hanya memperhalus)
  preprocess: true,   // aktifkan detrend + band-pass + smooth
};

export class BreathAnalyzer {
  constructor(options = {}) {
    this.o = { ...DEFAULTS, ...options };
    this.reset();
  }

  setPreprocess(enabled) {
    this.o.preprocess = Boolean(enabled);
  }

  reset() {
    this.t = [];
    this.v = [];
  }

  push(t, v) {
    const n = this.t.length;
    if (n && t - this.t[n - 1] > this.o.maxGapS) this.reset(); // data terputus
    this.t.push(t);
    this.v.push(v);
    const cutoff = t - (this.o.windowS + 5);
    while (this.t.length && this.t[0] < cutoff) {
      this.t.shift();
      this.v.shift();
    }
  }

  analyze() {
    const o = this.o;
    const n = this.t.length;
    if (n < 2) return { ready: false, dur: 0, minDataS: o.minDataS };
    const dur = this.t[n - 1] - this.t[0];
    if (dur < 4) return { ready: false, dur, minDataS: o.minDataS };

    // 1. Resample ke grid waktu rata. Lajunya mengikuti sampel yang benar-benar
    //    datang (maksimal maxFs), jadi tidak mengarang data di luar FPS asli.
    const est = (n - 1) / dur;
    const fs = clamp(est, o.minFs, o.maxFs);
    const m = Math.floor(dur * fs) + 1;
    const tg = new Float64Array(m);
    const raw = new Float64Array(m);
    let j = 0;
    for (let i = 0; i < m; i++) {
      const ti = this.t[0] + i / fs;
      while (j < n - 2 && this.t[j + 1] < ti) j++;
      const span = this.t[j + 1] - this.t[j] || 1e-9;
      const u = clamp((ti - this.t[j]) / span, 0, 1);
      raw[i] = this.v[j] + (this.v[j + 1] - this.v[j]) * u;
      tg[i] = ti;
    }

    // 2. Detrend: kurangi rata-rata bergerak yang panjang.
    const detrended = new Float64Array(m);
    const slow = movingAverage(raw, oddWindow(o.detrendS * fs));
    for (let i = 0; i < m; i++) detrended[i] = raw[i] - slow[i];

    // 3. Band-pass zero-phase (dengan padding refleksi di tepi agar ujung kanan grafik bersih).
    const padLen = Math.min(m - 1, Math.round(2.5 * fs));
    let filtered = filtfilt(detrended, biquad("highpass", o.bandLow, fs), padLen);
    filtered = filtfilt(filtered, biquad("lowpass", o.bandHigh, fs), padLen);

    // 4. Haluskan sedikit.
    filtered = movingAverage(filtered, oddWindow(o.smoothN));

    // Versi tanpa preprocessing (hanya buang rata-rata global) untuk pembanding.
    let rawMean = 0;
    for (let i = 0; i < m; i++) rawMean += raw[i];
    rawMean /= m;
    const centered = new Float64Array(m);
    for (let i = 0; i < m; i++) centered[i] = raw[i] - rawMean;

    const target = o.preprocess ? filtered : centered;

    const out = {
      ready: false,
      dur,
      fs,
      lowFps: est < 5,
      minDataS: o.minDataS,
      preprocess: o.preprocess,
      series: { t: tg, raw: centered, detrended, filtered },
    };
    if (dur < o.minDataS) return out;

    // 5. Estimasi laju dari bagian tengah (ujung dibuang).
    const k = o.preprocess ? Math.round(o.edgeTrimS * fs) : 0;
    const seg = target.slice(k, m - k);
    if (seg.length < 8 * fs) return out;

    const spec = spectrumPeak(seg, fs, o);
    const peaks = peakRate(seg, fs, o);

    out.ready = true;
    out.rateFft = spec.bpm;
    out.ratePeaks = peaks;
    out.ratio = spec.ratio;
    out.confident = spec.ratio >= o.confidentRatio;
    return out;
  }
}

// ---------- alat bantu ----------

function clamp(x, lo, hi) {
  return Math.min(Math.max(x, lo), hi);
}

function oddWindow(n) {
  const w = Math.max(1, Math.round(n));
  return w % 2 === 0 ? w + 1 : w;
}

// Rata-rata bergerak di tengah; di ujung, jendelanya menyempit.
function movingAverage(x, win) {
  const n = x.length;
  const half = Math.floor(win / 2);
  const P = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) P[i + 1] = P[i] + x[i];
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(n - 1, i + half);
    y[i] = (P[b + 1] - P[a]) / (b - a + 1);
  }
  return y;
}

// Filter biquad (resep RBJ Audio EQ Cookbook), Q = 1/sqrt(2).
function biquad(type, f0, fs) {
  const w0 = (2 * Math.PI * f0) / fs;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
  let b0, b1, b2;
  if (type === "highpass") {
    b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
  } else {
    b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
  }
  const a0 = 1 + alpha;
  return {
    b0: b0 / a0, b1: b1 / a0, b2: b2 / a0,
    a1: (-2 * cos) / a0, a2: (1 - alpha) / a0,
  };
}

function filt(x, c) {
  const y = new Float64Array(x.length);
  let z1 = 0, z2 = 0;
  for (let i = 0; i < x.length; i++) {
    const out = c.b0 * x[i] + z1;
    z1 = c.b1 * x[i] - c.a1 * out + z2;
    z2 = c.b2 * x[i] - c.a2 * out;
    y[i] = out;
  }
  return y;
}

function filtfilt(x, c, padLen = 0) {
  const n = x.length;
  const p = Math.min(Math.max(0, padLen), n - 1);
  if (p === 0) {
    const a = filt(x, c);
    a.reverse();
    const b = filt(a, c);
    b.reverse();
    return b;
  }
  const padded = new Float64Array(n + 2 * p);
  for (let i = 0; i < p; i++) padded[i] = 2 * x[0] - x[p - i];
  padded.set(x, p);
  for (let i = 0; i < p; i++) padded[p + n + i] = 2 * x[n - 1] - x[n - 2 - i];

  const a = filt(padded, c);
  a.reverse();
  const b = filt(a, c);
  b.reverse();
  return b.slice(p, p + n);
}

// FFT radix-2 sederhana (panjang harus pangkat dua).
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    const h = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < h; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + h] * cr - im[i + k + h] * ci;
        const vi = re[i + k + h] * ci + im[i + k + h] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + h] = ur - vr; im[i + k + h] = ui - vi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

// Cari puncak spektrum di pita napas. ratio = seberapa menonjol puncaknya.
function spectrumPeak(seg, fs, o) {
  const N = o.nfft;
  const len = seg.length;
  let mean = 0;
  for (let i = 0; i < len; i++) mean += seg[i];
  mean /= len;

  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < len; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (len - 1)); // jendela Hann
    re[i] = (seg[i] - mean) * w;
  }
  fft(re, im);

  const df = fs / N;
  const power = (k) => re[k] * re[k] + im[k] * im[k];
  const kLo = Math.ceil(o.bandLow / df);
  const kHi = Math.floor(o.bandHigh / df);

  let kPeak = kLo, best = -1, sum = 0;
  for (let k = kLo; k <= kHi; k++) {
    const p = power(k);
    sum += p;
    if (p > best) { best = p; kPeak = k; }
  }
  const meanBand = sum / (kHi - kLo + 1) || 1e-12;

  // Parabola di sekitar puncak supaya lebih halus dari ukuran bin.
  const pm = power(kPeak - 1), p0 = power(kPeak), pp = power(kPeak + 1);
  const denom = pm - 2 * p0 + pp;
  const delta = denom !== 0 ? clamp((0.5 * (pm - pp)) / denom, -1, 1) : 0;
  return { bpm: (kPeak + delta) * df * 60, ratio: best / meanBand };
}

// Hitung puncak gelombang; laju dari median jarak antar-puncak.
function peakRate(seg, fs, o) {
  const n = seg.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += seg[i];
  mean /= n;
  let varSum = 0;
  for (let i = 0; i < n; i++) varSum += (seg[i] - mean) ** 2;
  const minHeight = 0.3 * Math.sqrt(varSum / n);

  const minGap = Math.round(o.minPeakGapS * fs);
  const peaks = [];
  for (let i = 1; i < n - 1; i++) {
    if (seg[i] > seg[i - 1] && seg[i] >= seg[i + 1] && seg[i] - mean > minHeight) {
      const last = peaks.length - 1;
      if (last >= 0 && i - peaks[last] < minGap) {
        if (seg[i] > seg[peaks[last]]) peaks[last] = i;
      } else {
        peaks.push(i);
      }
    }
  }
  if (peaks.length < 3) return null;
  const gaps = [];
  for (let i = 1; i < peaks.length; i++) gaps.push((peaks[i] - peaks[i - 1]) / fs);
  gaps.sort((a, b) => a - b);
  const mid = gaps[Math.floor(gaps.length / 2)];
  return 60 / mid;
}