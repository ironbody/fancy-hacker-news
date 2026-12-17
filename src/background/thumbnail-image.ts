// Downloads a preview image and re-encodes it at display size.
// HN's Content-Security-Policy (img-src 'self') blocks <img> elements that point at
// other origins, so the content script cannot load thumbnails by URL. Instead the
// background fetches the image, shrinks it here, and hands the encoded bytes to the
// content script, which paints them onto a <canvas> (not subject to img-src).

export type ThumbnailVariant = 'row' | 'preview';

export interface EncodedThumbnail {
  /** Base64 image bytes. */
  data: string;
  /** MIME type of the encoded bytes. */
  type: string;
}

interface VariantSize {
  width: number;
  height: number;
  /** Crop to fill the box (row thumbnails), or fit inside it (link previews). */
  fit: 'cover' | 'contain';
}

// Row thumbnails render at 70x52 CSS px; 3x keeps them sharp on dense screens.
const VARIANT_SIZES: Record<ThumbnailVariant, VariantSize> = {
  row: { width: 210, height: 156, fit: 'cover' },
  preview: { width: 1200, height: 630, fit: 'contain' },
};

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const IMAGE_FETCH_TIMEOUT_MS = 10_000;
const ENCODE_QUALITY = 0.82;

const IMAGE_CACHE_NAME = 'fancy-hn-thumbnail-images-v1';
const IMAGE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_IMAGE_CACHE_ENTRIES = 3000;
const STORED_AT_HEADER = 'x-fancy-hn-stored-at';
let putsSincePrune = 0;

export function isThumbnailVariant(value: unknown): value is ThumbnailVariant {
  return value === 'row' || value === 'preview';
}

function computeDrawArea(source: { width: number; height: number }, size: VariantSize) {
  const scale = size.fit === 'cover'
    ? Math.max(size.width / source.width, size.height / source.height)
    : Math.min(size.width / source.width, size.height / source.height);
  // Never upscale small images; it only adds bytes.
  const factor = Math.min(scale, 1);
  const drawWidth = Math.max(1, Math.round(source.width * factor));
  const drawHeight = Math.max(1, Math.round(source.height * factor));

  if (size.fit === 'contain') {
    return { canvasWidth: drawWidth, canvasHeight: drawHeight, dx: 0, dy: 0, drawWidth, drawHeight };
  }

  const canvasWidth = Math.min(drawWidth, size.width);
  const canvasHeight = Math.min(drawHeight, size.height);
  return {
    canvasWidth,
    canvasHeight,
    dx: Math.round((canvasWidth - drawWidth) / 2),
    dy: Math.round((canvasHeight - drawHeight) / 2),
    drawWidth,
    drawHeight,
  };
}

async function encodeCanvas(canvas: OffscreenCanvas): Promise<Blob> {
  const webp = await canvas.convertToBlob({ type: 'image/webp', quality: ENCODE_QUALITY });
  // Browsers without a WebP encoder silently fall back to PNG, which is much larger.
  return webp.type === 'image/webp' ? webp : canvas.convertToBlob({ type: 'image/jpeg', quality: ENCODE_QUALITY });
}

/** Decodes an image blob and re-encodes it at the size the variant displays at. */
export async function resizeImage(blob: Blob, variant: ThumbnailVariant): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  try {
    const area = computeDrawArea(bitmap, VARIANT_SIZES[variant]);
    const canvas = new OffscreenCanvas(area.canvasWidth, area.canvasHeight);
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('2D canvas is unavailable');
    }
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, area.dx, area.dy, area.drawWidth, area.drawHeight);
    return await encodeCanvas(canvas);
  } finally {
    bitmap.close();
  }
}

async function downloadImage(imageUrl: string): Promise<Blob> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), IMAGE_FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(imageUrl, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
      headers: { Accept: 'image/avif,image/webp,image/png,image/*;q=0.8' },
    });
    if (!response.ok) {
      throw new Error(`Image request failed with ${response.status}`);
    }

    const declaredLength = Number(response.headers.get('content-length'));
    if (declaredLength > MAX_IMAGE_BYTES) {
      response.body?.cancel().catch(() => {});
      throw new Error('Image is too large');
    }

    const blob = await response.blob();
    if (blob.size > MAX_IMAGE_BYTES) {
      throw new Error('Image is too large');
    }
    return blob;
  } finally {
    clearTimeout(timeout);
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

function cacheKey(storyUrl: string, variant: ThumbnailVariant): string {
  // Cache Storage needs http(s) request keys; this host is reserved and never fetched.
  return `https://thumbnails.fancy-hn.invalid/${variant}?u=${encodeURIComponent(storyUrl)}`;
}

function openImageCache(): Promise<Cache | null> {
  return typeof caches === 'undefined' ? Promise.resolve(null) : caches.open(IMAGE_CACHE_NAME).catch(() => null);
}

async function readCachedImage(storyUrl: string, variant: ThumbnailVariant): Promise<Blob | null> {
  const cache = await openImageCache();
  const response = await cache?.match(cacheKey(storyUrl, variant));
  if (!response) {
    return null;
  }

  const storedAt = Number(response.headers.get(STORED_AT_HEADER));
  if (!storedAt || Date.now() - storedAt > IMAGE_CACHE_TTL_MS) {
    await cache!.delete(cacheKey(storyUrl, variant));
    return null;
  }
  return response.blob();
}

async function pruneImageCache(cache: Cache) {
  const keys = await cache.keys();
  const excess = keys.length - MAX_IMAGE_CACHE_ENTRIES;
  // Cache keys come back in insertion order, so drop the oldest.
  await Promise.all(keys.slice(0, Math.max(0, excess)).map(key => cache.delete(key)));
}

async function writeCachedImage(storyUrl: string, variant: ThumbnailVariant, blob: Blob) {
  const cache = await openImageCache();
  if (!cache) {
    return;
  }

  await cache.put(cacheKey(storyUrl, variant), new Response(blob, {
    headers: { 'content-type': blob.type, [STORED_AT_HEADER]: String(Date.now()) },
  }));

  putsSincePrune += 1;
  if (putsSincePrune >= 50) {
    putsSincePrune = 0;
    await pruneImageCache(cache);
  }
}

/**
 * Returns the story's thumbnail encoded for the given variant, from cache when possible.
 * Throws when the image cannot be downloaded or decoded.
 */
export async function loadEncodedThumbnail(
  storyUrl: string,
  imageUrl: string,
  variant: ThumbnailVariant,
): Promise<EncodedThumbnail> {
  let blob = await readCachedImage(storyUrl, variant).catch(() => null);
  if (!blob) {
    blob = await resizeImage(await downloadImage(imageUrl), variant);
    await writeCachedImage(storyUrl, variant, blob).catch(() => {});
  }
  return { data: await blobToBase64(blob), type: blob.type };
}
