// capture.js: "penjaga pintu kamera"
// Tugasnya: minta izin kamera, nyalakan webcam, lalu kirim setiap frame
// beserta JAM PERSIS frame itu (detik). Jam asli penting karena FPS webcam
// tidak selalu rata, dan itu bisa merusak hitungan napas.

export async function startCamera(video) {
  // Kamera di browser hanya boleh jalan di HTTPS (atau localhost).
  if (!window.isSecureContext) throw new Error("INSECURE");
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error("UNSUPPORTED");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      width: { ideal: 1280 },
      height: { ideal: 720 },
      facingMode: "user",
    },
    audio: false,
  });

  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  return stream;
}

export function stopCamera(video) {
  const stream = video.srcObject;
  if (stream) stream.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
}

// Memanggil callback(t, video) sekali untuk setiap frame BARU.
// t = waktu dalam detik (jam asli browser). Mengembalikan fungsi stop().
export function onFrame(video, callback) {
  let running = true;

  if ("requestVideoFrameCallback" in HTMLVideoElement.prototype) {
    const loop = (now) => {
      if (!running) return;
      callback(now / 1000, video);
      video.requestVideoFrameCallback(loop);
    };
    video.requestVideoFrameCallback(loop);
  } else {
    // Cadangan untuk browser lama: lewati frame yang sama.
    let lastTime = -1;
    const loop = (now) => {
      if (!running) return;
      if (video.currentTime !== lastTime) {
        lastTime = video.currentTime;
        callback(now / 1000, video);
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  return () => {
    running = false;
  };
}

// Mengubah error teknis jadi pesan yang mudah dipahami pengguna.
export function friendlyError(err) {
  const name = err && (err.name || err.message);
  switch (name) {
    case "INSECURE":
      return "Kamera hanya bisa dipakai lewat HTTPS. Buka lewat alamat https:// atau localhost.";
    case "UNSUPPORTED":
      return "Browser ini tidak mendukung kamera. Coba Chrome atau Edge terbaru.";
    case "NotAllowedError":
      return "Izin kamera ditolak. Klik ikon gembok di address bar, izinkan kamera, lalu muat ulang.";
    case "NotFoundError":
      return "Kamera tidak ditemukan. Pastikan webcam terpasang.";
    case "NotReadableError":
      return "Kamera sedang dipakai aplikasi lain. Tutup aplikasi itu lalu coba lagi.";
    default:
      return "Kamera gagal menyala: " + (err && err.message ? err.message : "alasan tidak diketahui");
  }
}