import { Bytes, doc, getDoc } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { db } from './firebase';

/** No Cloud Storage on the free plan: images live inside Firestore docs, so they are shrunk hard first. */
export async function compressImage(file: Blob, opts: { maxDim: number; maxBytes: number }): Promise<{ bytes: Uint8Array; mime: 'image/webp' | 'image/jpeg'; width: number; height: number }> {
  const bmp = await createImageBitmap(file).catch(() => { throw new Error('That file could not be read as an image.'); });
  let scale = Math.min(1, opts.maxDim / Math.max(bmp.width, bmp.height));
  for (let attempt = 0; attempt < 7; attempt++) {
    const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d')!.drawImage(bmp, 0, 0, w, h);                      // re-encoding through a canvas also strips EXIF/GPS
    for (const q of [0.82, 0.68, 0.52]) {
      let blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/webp', q));
      let mime: 'image/webp' | 'image/jpeg' = 'image/webp';
      if (!blob || blob.type !== 'image/webp') { blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/jpeg', q)); mime = 'image/jpeg'; }
      if (blob && blob.size <= opts.maxBytes) return { bytes: new Uint8Array(await blob.arrayBuffer()), mime, width: w, height: h };
    }
    scale *= 0.75;
  }
  bmp.close?.();
  throw new Error('That image is too detailed to send. Try a smaller one.');
}

const urls = new Map<string, string>();
/** Object URL for stored bytes, cached by key so scrolling does not re-create blobs. */
export function bytesUrl(key: string, bytes: Bytes, mime: string) {
  let u = urls.get(key);
  if (!u) { u = URL.createObjectURL(new Blob([bytes.toUint8Array() as BlobPart], { type: mime })); urls.set(key, u); }
  return u;
}

const avatarCache = new Map<string, Promise<string | null>>();
export function useAvatarUrl(uid?: string, has?: boolean, version?: number) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!uid || !has) return;
    const key = `${uid}:${version ?? 0}`;
    let p = avatarCache.get(key);
    if (!p) {
      p = getDoc(doc(db, 'avatars', uid)).then(s => (s.exists() ? bytesUrl(key, s.data().bytes as Bytes, s.data().mime) : null)).catch(() => null);
      avatarCache.set(key, p);
    }
    let live = true; p.then(u => live && setUrl(u));
    return () => { live = false; };
  }, [uid, has, version]);
  return url;
}
