/**
 * Checks and cleans uploaded screenshots and clips (SOC-016, SOC-017). The file type comes from the bytes, never from
 * the name or the browser; images lose every metadata block (EXIF can hold GPS location, device and time).
 */
export const MEDIA_LIMITS = { image: 5 * 1024 * 1024, video: 50 * 1024 * 1024 } as const;
export type MediaMime = 'image/png' | 'image/jpeg' | 'video/mp4' | 'video/webm';

export function sniff(buf: Buffer): MediaMime | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 12 && buf.toString('latin1', 4, 8) === 'ftyp') return 'video/mp4';
  if (buf.length >= 4 && buf.readUInt32BE(0) === 0x1a45dfa3) return 'video/webm';
  return null;
}

/** PNG: keep only the chunks needed to draw the picture. Returns null if the file is malformed. */
export function stripPng(buf: Buffer): Buffer | null {
  const keep = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'sRGB', 'cHRM', 'sBIT', 'pHYs']);
  const out: Buffer[] = [buf.subarray(0, 8)];
  let i = 8;
  let sawEnd = false;
  while (i + 12 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString('latin1', i + 4, i + 8);
    const end = i + 12 + len;
    if (end > buf.length) return null;
    if (keep.has(type)) out.push(buf.subarray(i, end));
    i = end;
    if (type === 'IEND') { sawEnd = true; break; }
  }
  return sawEnd ? Buffer.concat(out) : null;
}

/** JPEG: drop APP1..APP15 (EXIF, XMP, maker notes) and comments; keep APP0 (JFIF) and the image data. */
export function stripJpeg(buf: Buffer): Buffer | null {
  const out: Buffer[] = [buf.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1]!;
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { out.push(buf.subarray(i, i + 2)); i += 2; continue; }
    const len = buf.readUInt16BE(i + 2);
    const end = i + 2 + len;
    if (end > buf.length) return null;
    if (marker === 0xda) { out.push(buf.subarray(i)); return Buffer.concat(out); } // start of scan: the rest is image data
    const isApp = marker >= 0xe1 && marker <= 0xef;
    if (!isApp && marker !== 0xfe) out.push(buf.subarray(i, end));
    i = end;
  }
  return null;
}

export function cleanMedia(buf: Buffer): { mime: MediaMime; kind: 'image' | 'video'; data: Buffer } | { error: string } {
  const mime = sniff(buf);
  if (!mime) return { error: 'Only PNG or JPEG pictures and MP4 or WebM clips can be shared' };
  const kind = mime.startsWith('image/') ? 'image' : 'video';
  if (buf.length > MEDIA_LIMITS[kind]) return { error: kind === 'image' ? 'Pictures can be up to 5 MB' : 'Clips can be up to 50 MB' };
  if (kind === 'video') return { mime, kind, data: buf };
  const data = mime === 'image/png' ? stripPng(buf) : stripJpeg(buf);
  if (!data) return { error: 'That picture looks damaged. Try another one.' };
  return { mime, kind, data };
}
