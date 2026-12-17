// Resolves preview images for story links, the way Reddit shows link thumbnails.
// Runs in the background context: Chromium's MV3 service worker has no DOMParser,
// so page metadata is read with string scanning instead of a DOM.

const IMAGE_EXTENSION_RE = /\.(?:avif|gif|jpe?g|png|webp)$/i;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be']);
const HN_HOST = 'news.ycombinator.com';

// Ordered by preference: the first property found wins.
const IMAGE_META_KEYS = [
  'og:image:secure_url',
  'og:image',
  'og:image:url',
  'twitter:image',
  'twitter:image:src',
] as const;

/** Upper bound on bytes read from a page while looking for its <head> metadata. */
export const MAX_HEAD_BYTES = 512 * 1024;
const FETCH_TIMEOUT_MS = 8000;

export function isThumbnailCandidateUrl(url: string): boolean {
  const parsed = URL.parse(url);
  return parsed !== null
    && (parsed.protocol === 'https:' || parsed.protocol === 'http:')
    && parsed.hostname !== HN_HOST;
}

function youtubeVideoId(url: URL): string | null {
  if (!YOUTUBE_HOSTS.has(url.hostname)) {
    return null;
  }

  const id = url.hostname === 'youtu.be'
    ? url.pathname.slice(1)
    : url.searchParams.get('v') ?? url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1];
  return id && /^[\w-]{6,}$/.test(id) ? id : null;
}

/** Thumbnails that can be derived from the URL alone, without fetching the page. */
export function thumbnailFromUrl(url: string): string | null {
  const parsed = URL.parse(url);
  if (!parsed) {
    return null;
  }

  const videoId = youtubeVideoId(parsed);
  if (videoId) {
    return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  }

  return IMAGE_EXTENSION_RE.test(parsed.pathname) ? parsed.href : null;
}

function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith('#x')) {
      return String.fromCodePoint(Number.parseInt(lower.slice(2), 16));
    }
    if (lower.startsWith('#')) {
      return String.fromCodePoint(Number.parseInt(lower.slice(1), 10));
    }
    return { amp: '&', quot: '"', apos: '\'', lt: '<', gt: '>' }[lower] ?? match;
  });
}

function parseAttributes(tag: string): Map<string, string> {
  const attributes = new Map<string, string>();
  const attributeRe = /([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  for (const match of tag.matchAll(attributeRe)) {
    attributes.set(match[1]!.toLowerCase(), decodeHtmlEntities(match[2] ?? match[3] ?? match[4] ?? '').trim());
  }
  return attributes;
}

function resolveImageUrl(value: string | undefined, baseUrl: string): string | null {
  if (!value) {
    return null;
  }

  const resolved = URL.parse(value, baseUrl);
  return resolved && (resolved.protocol === 'https:' || resolved.protocol === 'http:') ? resolved.href : null;
}

/** Finds the best preview image declared in a page's HTML head. */
export function extractThumbnailFromHtml(html: string, pageUrl: string): string | null {
  const headEnd = html.search(/<\/head\s*>/i);
  const head = headEnd === -1 ? html : html.slice(0, headEnd);
  const baseHref = parseAttributes(head.match(/<base\b[^>]*>/i)?.[0] ?? '').get('href');
  const baseUrl = URL.parse(baseHref ?? '', pageUrl)?.href ?? pageUrl;

  const metaImages = new Map<string, string>();
  let linkImage: string | undefined;

  for (const [tag] of head.matchAll(/<(?:meta|link)\b[^>]*>/gi)) {
    const attributes = parseAttributes(tag);
    if (tag.slice(1, 5).toLowerCase() === 'link') {
      if (attributes.get('rel')?.toLowerCase().split(/\s+/).includes('image_src')) {
        linkImage ??= attributes.get('href');
      }
      continue;
    }

    const key = (attributes.get('property') ?? attributes.get('name') ?? attributes.get('itemprop'))?.toLowerCase();
    const content = attributes.get('content');
    if (key && content && !metaImages.has(key)) {
      metaImages.set(key, content);
    }
  }

  for (const key of IMAGE_META_KEYS) {
    const url = resolveImageUrl(metaImages.get(key), baseUrl);
    if (url) {
      return url;
    }
  }

  return resolveImageUrl(linkImage ?? metaImages.get('image'), baseUrl);
}

async function readHead(response: Response): Promise<string> {
  if (!response.body) {
    return (await response.text()).slice(0, MAX_HEAD_BYTES);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let html = '';
  let bytesRead = 0;

  try {
    while (bytesRead < MAX_HEAD_BYTES) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      bytesRead += value.byteLength;
      html += decoder.decode(value, { stream: true });
      if (/<\/head\s*>/i.test(html.slice(-value.byteLength - 16))) {
        break;
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }

  return html;
}

/** Fetches a story link and returns the image a link preview would use, if any. */
export async function fetchThumbnail(url: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  const fromUrl = thumbnailFromUrl(url);
  if (fromUrl) {
    return fromUrl;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetchImpl(url, {
      credentials: 'omit',
      redirect: 'follow',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
      headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,image/*;q=0.8' },
    });
    if (!response.ok) {
      return null;
    }

    const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
    if (contentType.startsWith('image/')) {
      response.body?.cancel().catch(() => {});
      return response.url || url;
    }
    if (contentType && !contentType.includes('html')) {
      response.body?.cancel().catch(() => {});
      return null;
    }

    return extractThumbnailFromHtml(await readHead(response), response.url || url);
  } finally {
    clearTimeout(timeout);
  }
}
