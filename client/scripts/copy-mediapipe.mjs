// Serves the MediaPipe face-check runtime (and, when it can be downloaded, its model) from our own site,
// so phones don't need to contact any other service during sign-up.
import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';

const from = 'node_modules/@mediapipe/tasks-vision/wasm';
const to = 'public/mediapipe';
mkdirSync(to, { recursive: true });
for (const f of readdirSync(from).filter((f) => f.startsWith('vision_'))) cpSync(`${from}/${f}`, `${to}/${f}`);
console.log('MediaPipe runtime copied to public/mediapipe');

const MODEL = `${to}/blaze_face_short_range.tflite`;
const URL_ = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
if (!existsSync(MODEL)) {
  try {
    const r = await fetch(URL_);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    writeFileSync(MODEL, Buffer.from(await r.arrayBuffer()));
    console.log('Face-check model saved to public/mediapipe');
  } catch (e) {
    console.warn(`Could not download the face-check model (${e.message}); the app will fetch it from Google when needed.`);
  }
}
