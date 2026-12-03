// chart.js: "tukang gambar grafik"
// Menggambar beberapa garis sinyal dari windowS detik terakhir di sebuah canvas.
// Setiap garis diskalakan sendiri (dibuat rata-rata 0), jadi yang dibandingkan
// adalah BENTUK gelombangnya, bukan angka aslinya.

export function drawChart(canvas, series, windowS) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const css = getComputedStyle(document.documentElement);
  const color = (name) => css.getPropertyValue("--" + name).trim() || "#888";
  const pad = 14;

  // Garis tengah
  ctx.strokeStyle = color("line");
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();

  const usable = series.filter((s) => s.t && s.t.length > 1);
  if (!usable.length) {
    ctx.fillStyle = color("muted");
    ctx.font = "14px system-ui, sans-serif";
    ctx.fillText("Menunggu data napas…", 12, h / 2 - 8);
    return;
  }

  const tEnd = Math.max(...usable.map((s) => s.t[s.t.length - 1]));
  const tStart = tEnd - windowS;
  const xOf = (t) => ((t - tStart) / windowS) * w;

  // Garis waktu tiap 5 detik
  ctx.fillStyle = color("muted");
  ctx.font = "11px system-ui, sans-serif";
  for (let s = 5; s < windowS; s += 5) {
    const x = xOf(tEnd - s);
    ctx.strokeStyle = color("line");
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
    ctx.fillText("-" + s + " dtk", x + 3, h - 4);
  }

  for (const s of usable) {
    // Skala: rata-rata dan simpangan baku di dalam jendela
    let n = 0, mean = 0;
    for (let i = 0; i < s.t.length; i++) {
      if (s.t[i] >= tStart) { mean += s.v[i]; n++; }
    }
    if (n < 2) continue;
    mean /= n;
    let varSum = 0;
    for (let i = 0; i < s.t.length; i++) {
      if (s.t[i] >= tStart) varSum += (s.v[i] - mean) ** 2;
    }
    const sd = Math.sqrt(varSum / n) || 1e-9;

    ctx.strokeStyle = color(s.color);
    ctx.lineWidth = s.width || 2;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < s.t.length; i++) {
      if (s.t[i] < tStart) continue;
      const z = Math.max(-3, Math.min(3, (s.v[i] - mean) / sd));
      const y = h / 2 - (z / 3) * (h / 2 - pad); // naik = ke atas
      if (!started) { ctx.moveTo(xOf(s.t[i]), y); started = true; }
      else ctx.lineTo(xOf(s.t[i]), y);
    }
    ctx.stroke();
  }
}