import { badRequest } from './errors.js';

const MAX_BYTES = 400 * 1024;

/** Accepts a data URL from the phone camera and returns the image bytes after checking the real file type. */
export function decodePhoto(dataUrl: string): { bytes: Buffer; mime: string } {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) throw badRequest('Photo must be a JPEG, PNG or WEBP image');
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length > MAX_BYTES) throw badRequest('Photo is too large (max 400 KB)');
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isWebp = bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  const real = isJpeg ? 'image/jpeg' : isPng ? 'image/png' : isWebp ? 'image/webp' : null;
  if (!real) throw badRequest('Photo file is not a valid image');
  return { bytes, mime: real };
}
