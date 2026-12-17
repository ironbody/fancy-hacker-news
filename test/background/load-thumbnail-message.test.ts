import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeLoadThumbnailMessage } from '@/utils/extension-messages';

type RuntimeMessageListener = (
  message: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void,
) => boolean | undefined;

const PAGE_HTML = '<head><meta property="og:image" content="https://cdn.example.com/og.png"></head>';
const canvasSizes: [number, number][] = [];

function stubImagePipeline() {
  canvasSizes.length = 0;
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1200, height: 630, close: vi.fn() })));
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(public width: number, public height: number) {
      canvasSizes.push([width, height]);
    }

    getContext() {
      return { drawImage: vi.fn(), imageSmoothingQuality: 'low' };
    }

    async convertToBlob({ type }: { type: string }) {
      return new Blob(['encoded'], { type });
    }
  });
}

function stubFetch() {
  const fetchMock = vi.fn(async (url: string) => url.startsWith('https://cdn.example.com/')
    ? new Response(new Blob(['png-bytes'], { type: 'image/png' }), { headers: { 'content-type': 'image/png' } })
    : new Response(PAGE_HTML, { headers: { 'content-type': 'text/html' } }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function loadBackgroundListener(): Promise<RuntimeMessageListener> {
  const listeners: RuntimeMessageListener[] = [];
  const stored: Record<string, unknown> = {};
  vi.stubGlobal('chrome', {
    runtime: {
      onMessage: {
        addListener: vi.fn((listener: RuntimeMessageListener) => {
          listeners.push(listener);
        }),
      },
    },
    storage: {
      local: {
        get: vi.fn((key: string, callback: (result: Record<string, unknown>) => void) => callback({ [key]: stored[key] })),
        set: vi.fn((values: Record<string, unknown>, callback: () => void) => {
          Object.assign(stored, values);
          callback();
        }),
      },
    },
  });

  await import('@/background/main');
  return listeners[0]!;
}

function send(listener: RuntimeMessageListener, message: unknown) {
  return new Promise((resolve) => {
    expect(listener(message, {}, resolve)).toBe(true);
  });
}

describe('background thumbnail loading', () => {
  afterEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns the preview image re-encoded at row size and reuses the page lookup', async () => {
    stubImagePipeline();
    const fetchMock = stubFetch();
    const listener = await loadBackgroundListener();

    const response = await send(listener, makeLoadThumbnailMessage('https://example.com/a', 'row'));

    expect(response).toEqual({ ok: true, image: { data: btoa('encoded'), type: 'image/webp' } });
    // 1200x630 covers 210x156 at 0.2476x, then crops to the box.
    expect(canvasSizes).toEqual([[210, 156]]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['https://example.com/a', 'https://cdn.example.com/og.png']);
    expect(fetchMock).toHaveBeenCalledWith('https://cdn.example.com/og.png', expect.objectContaining({ credentials: 'omit' }));

    await send(listener, makeLoadThumbnailMessage('https://example.com/a', 'preview'));
    expect(canvasSizes).toEqual([[210, 156], [1200, 630]]);
    expect(fetchMock.mock.calls.filter(([url]) => url === 'https://example.com/a')).toHaveLength(1);
  });

  it('answers null when the image cannot be decoded', async () => {
    stubImagePipeline();
    vi.stubGlobal('createImageBitmap', vi.fn(async () => {
      throw new DOMException('Undecodable', 'InvalidStateError');
    }));
    stubFetch();
    const listener = await loadBackgroundListener();

    await expect(send(listener, makeLoadThumbnailMessage('https://example.com/svg', 'row'))).resolves.toEqual({ ok: true, image: null });
  });

  it('ignores HN URLs, non-http URLs and unknown sizes', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const listener = await loadBackgroundListener();

    expect(listener(makeLoadThumbnailMessage('https://news.ycombinator.com/item?id=1', 'row'), {}, vi.fn())).toBe(false);
    expect(listener(makeLoadThumbnailMessage('chrome://settings', 'row'), {}, vi.fn())).toBe(false);
    expect(listener({ type: 'fancy-hn/load-thumbnail', url: 'https://example.com', variant: 'huge' }, {}, vi.fn())).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
