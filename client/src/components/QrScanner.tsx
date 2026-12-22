import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Alert, Button } from './ui';

/** Reads a QR code with the phone's back camera. Works in the installed app on Android and iPhone. */
export function QrScanner({ onResult, onClose }: { onResult: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let done = false;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

    const tick = () => {
      const v = video.current;
      if (done || !v) return;
      if (v.readyState >= 2 && v.videoWidth) {
        const scale = Math.min(1, 640 / v.videoWidth);
        canvas.width = Math.round(v.videoWidth * scale);
        canvas.height = Math.round(v.videoHeight * scale);
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
        if (code?.data) { done = true; onResult(code.data); return; }
      }
      raf = requestAnimationFrame(tick);
    };

    navigator.mediaDevices?.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then((s) => {
        stream = s;
        if (video.current) { video.current.srcObject = s; void video.current.play(); }
        raf = requestAnimationFrame(tick);
      })
      .catch(() => setError('Could not open the camera. Allow camera access for this app and try again.'));

    return () => { done = true; cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); };
  }, [onResult]);

  return (
    <div className="space-y-3">
      {error ? <Alert>{error}</Alert> : (
        <div className="relative mx-auto aspect-square w-full max-w-xs overflow-hidden rounded-2xl bg-black">
          <video ref={video} playsInline muted className="size-full object-cover" />
          <div className="pointer-events-none absolute inset-8 rounded-xl border-4 border-white/80" />
        </div>
      )}
      <p className="text-center text-sm text-ink/60">Point the camera at the QR code on the office wall.</p>
      <Button variant="secondary" className="w-full" onClick={onClose}>Close camera</Button>
    </div>
  );
}

/** The printed code holds a link like https://…/clock?code=XYZ; accept that or the bare code. */
export function extractClockCode(text: string): string {
  try { return new URL(text).searchParams.get('code') ?? text; } catch { return text; }
}
