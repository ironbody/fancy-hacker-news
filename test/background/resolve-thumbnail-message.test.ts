import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeResolveThumbnailMessage } from '@/utils/extension-messages';

type RuntimeMessageListener = (
  message: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void,
) => boolean | undefined;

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

function send(listener: RuntimeMessageListener, url: string) {
  return new Promise((resolve) => {
    expect(listener(makeResolveThumbnailMessage(url), {}, resolve)).toBe(true);
  });
}

describe('background thumbnail lookup', () => {
  afterEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('resolves and caches the page preview image', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(new Response(
      '<head><meta property="og:image" content="https://cdn.example.com/og.png"></head>',
      { headers: { 'content-type': 'text/html' } },
    )));
    vi.stubGlobal('fetch', fetchMock);
    const listener = await loadBackgroundListener();

    await expect(send(listener, 'https://example.com/a')).resolves.toEqual({ ok: true, thumbnailUrl: 'https://cdn.example.com/og.png' });
    await expect(send(listener, 'https://example.com/a')).resolves.toEqual({ ok: true, thumbnailUrl: 'https://cdn.example.com/og.png' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ignores HN and non-http URLs', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const listener = await loadBackgroundListener();

    expect(listener(makeResolveThumbnailMessage('https://news.ycombinator.com/item?id=1'), {}, vi.fn())).toBe(false);
    expect(listener(makeResolveThumbnailMessage('chrome://settings'), {}, vi.fn())).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
