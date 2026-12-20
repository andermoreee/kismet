import sharp from 'sharp';

export type Sniffed = { kind: 'image' | 'voice'; mime: string; ext: string };

/** Identify content from magic bytes. Never trust the client's MIME type or extension. */
export function sniff(b: Buffer): Sniffed | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: 'image', mime: 'image/jpeg', ext: 'jpg' };
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { kind: 'image', mime: 'image/png', ext: 'png' };
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return { kind: 'image', mime: 'image/webp', ext: 'webp' };
  if (b.subarray(0, 3).toString() === 'GIF') return { kind: 'image', mime: 'image/gif', ext: 'gif' };
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { kind: 'voice', mime: 'audio/webm', ext: 'webm' };
  if (b.subarray(0, 4).toString() === 'OggS') return { kind: 'voice', mime: 'audio/ogg', ext: 'ogg' };
  if (b.subarray(4, 8).toString() === 'ftyp') return { kind: 'voice', mime: 'audio/mp4', ext: 'm4a' };
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WAVE') return { kind: 'voice', mime: 'audio/wav', ext: 'wav' };
  return null;
}

/** Decode + re-encode: proves the file is a real image, strips EXIF/GPS, bounds dimensions. */
export async function normaliseImage(input: Buffer, opts: { max: number; square?: boolean }): Promise<{ data: Buffer; width: number; height: number }> {
  const img = sharp(input, { failOn: 'error', limitInputPixels: 40_000_000 }).rotate();
  const pipeline = opts.square
    ? img.resize(opts.max, opts.max, { fit: 'cover', position: 'attention' })
    : img.resize({ width: opts.max, height: opts.max, fit: 'inside', withoutEnlargement: true });
  const { data, info } = await pipeline.webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}
