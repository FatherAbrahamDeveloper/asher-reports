// Optional check that a profile photo shows exactly one face. Runs on the phone; nothing is sent anywhere.
// If the detector can't load (weak network, old phone), sign-up still works and the photo is marked "not checked".
import type { FaceDetector } from '@mediapipe/tasks-vision';

const LOCAL_MODEL = '/mediapipe/blaze_face_short_range.tflite';
const REMOTE_MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';

let detectorPromise: Promise<FaceDetector | null> | null = null;

export function loadFaceDetector(): Promise<FaceDetector | null> {
  detectorPromise ??= (async () => {
    try {
      const { FilesetResolver, FaceDetector } = await import('@mediapipe/tasks-vision');
      const vision = await FilesetResolver.forVisionTasks('/mediapipe');
      const make = (modelAssetPath: string) => FaceDetector.createFromOptions(vision, { baseOptions: { modelAssetPath }, runningMode: 'IMAGE', minDetectionConfidence: 0.6 });
      // Our own copy first (saved at build time); Google's public copy only if that is missing.
      return await make(LOCAL_MODEL).catch(() => make(REMOTE_MODEL));
    } catch (e) {
      console.warn('Face detector unavailable', e);
      return null;
    }
  })();
  return detectorPromise;
}

export type FaceCheck = { checked: boolean; faces: number };

export async function checkFaces(canvas: HTMLCanvasElement, timeoutMs = 8000): Promise<FaceCheck> {
  const detector = await Promise.race([
    loadFaceDetector(),
    new Promise<null>((r) => setTimeout(() => r(null), timeoutMs)),
  ]);
  if (!detector) return { checked: false, faces: 0 };
  try {
    return { checked: true, faces: detector.detect(canvas).detections.length };
  } catch {
    return { checked: false, faces: 0 };
  }
}
