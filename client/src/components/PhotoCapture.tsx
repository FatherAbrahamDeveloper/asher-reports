import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Spinner } from './ui';
import { checkFaces, loadFaceDetector } from '../lib/face';

export type CapturedPhoto = { dataUrl: string; faceChecked: boolean };
const MAX_SIDE = 480;

/** Takes a selfie with the front camera, or falls back to the phone's own camera/photo picker. */
export function PhotoCapture({ value, onChange }: { value: CapturedPhoto | null; onChange: (p: CapturedPhoto | null) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const stop = () => { streamRef.current?.getTracks().forEach((t) => t.stop()); streamRef.current = null; setCameraOn(false); };
  useEffect(() => stop, []);

  async function start() {
    setProblem(null);
    void loadFaceDetector(); // warm up in the background
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 720 } }, audio: false });
      streamRef.current = stream;
      setCameraOn(true);
      requestAnimationFrame(() => { if (videoRef.current) { videoRef.current.srcObject = stream; void videoRef.current.play(); } });
    } catch {
      setProblem('Could not open the camera. Allow camera access, or use "Choose photo" instead.');
    }
  }

  async function finish(source: CanvasImageSource, w: number, h: number, mirror: boolean) {
    setBusy(true);
    const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d')!;
    if (mirror) { ctx.translate(canvas.width, 0); ctx.scale(-1, 1); }
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const result = await checkFaces(canvas);
    setBusy(false);
    if (result.checked && result.faces === 0) { setProblem('No face found. Face the camera in good light and try again.'); return; }
    if (result.checked && result.faces > 1) { setProblem('More than one face found. Only you should be in the photo.'); return; }
    setProblem(null);
    onChange({ dataUrl: canvas.toDataURL('image/jpeg', 0.82), faceChecked: result.checked });
    stop();
  }

  const snap = () => {
    const v = videoRef.current;
    if (v?.videoWidth) void finish(v, v.videoWidth, v.videoHeight, true);
  };

  const pickFile = (file: File | undefined) => {
    if (!file) return;
    const img = new Image();
    img.onload = () => { void finish(img, img.naturalWidth, img.naturalHeight, false); URL.revokeObjectURL(img.src); };
    img.onerror = () => setProblem('That file is not a photo we can read.');
    img.src = URL.createObjectURL(file);
  };

  return (
    <div className="space-y-3">
      <div className="mx-auto flex aspect-square w-56 items-center justify-center overflow-hidden rounded-full border-4 border-brand-accent/70 bg-ink/5">
        {cameraOn ? (
          <video ref={videoRef} playsInline muted className="size-full -scale-x-100 object-cover" />
        ) : value ? (
          <img src={value.dataUrl} alt="Your profile photo" className="size-full object-cover" />
        ) : (
          <span className="px-6 text-center text-sm text-ink/50">Your photo will appear here</span>
        )}
      </div>
      {busy && <div className="flex items-center justify-center gap-2 text-sm text-ink/60"><Spinner small /> Checking photo…</div>}
      {problem && <Alert>{problem}</Alert>}
      <div className="flex flex-wrap justify-center gap-2">
        {cameraOn ? (
          <>
            <Button type="button" onClick={snap} disabled={busy}>Take photo</Button>
            <Button type="button" variant="ghost" onClick={stop}>Cancel</Button>
          </>
        ) : (
          <>
            <Button type="button" onClick={start}>{value ? 'Retake photo' : 'Open camera'}</Button>
            <label className="inline-flex min-h-11 cursor-pointer items-center rounded-xl border border-ink/15 bg-surface px-4 font-medium hover:bg-ink/5">
              Choose photo
              <input type="file" accept="image/*" capture="user" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
            </label>
          </>
        )}
      </div>
    </div>
  );
}
