// @vitest-environment jsdom

import type { ItemDetail } from '@/parsers/item';
import type { Story } from '@/parsers/story-list';
import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import StoryDetail from '@/content/components/stories/StoryDetail.vue';
import StoryRow from '@/content/components/stories/StoryRow.vue';
import { makeDefaultSettings } from '@/state/settings';
import { EXTENSION_SETTINGS_KEY } from '@/state/settings-context';
import { LOAD_THUMBNAIL_MESSAGE_TYPE } from '@/utils/extension-messages';
import { mountComponent } from '../helpers/mount-component';

function makeStory(overrides: Partial<Story> = {}): Story {
  return {
    id: '10',
    rank: 1,
    title: 'Example story',
    url: 'https://example.com/story',
    site: 'example.com',
    score: 12,
    author: 'dang',
    authorIsNew: false,
    age: '1 hour ago',
    ageTimestamp: '2026-04-06T00:01:00.000Z',
    ageLink: 'item?id=10',
    commentCount: 3,
    commentLink: 'item?id=10',
    isJob: false,
    hideAction: { kind: 'unavailable' },
    voteState: { kind: 'unavailable' },
    isDead: false,
    isFlagged: false,
    isDeleted: false,
    ...overrides,
  };
}

interface FakeBitmap { width: number; height: number; label: string }

/** Answers lookups from `thumbnails` (story URL -> label) and decodes labels into fake bitmaps. */
function stubThumbnailLookup(thumbnails: Record<string, string | null>) {
  const sendMessage = vi.fn((message: { type: string; url: string; variant: string }, callback: (response: unknown) => void) => {
    expect(message.type).toBe(LOAD_THUMBNAIL_MESSAGE_TYPE);
    const label = thumbnails[message.url];
    callback({ ok: true, image: label ? { data: btoa(`${message.variant}:${label}`), type: 'image/webp' } : null });
  });
  vi.stubGlobal('chrome', { runtime: { sendMessage, lastError: undefined } });
  vi.stubGlobal('createImageBitmap', vi.fn(async (blob: Blob): Promise<FakeBitmap> => (
    { width: 210, height: 156, label: await blob.text() }
  )));
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
  return { sendMessage, drawImage };
}

function mountWithThumbnails(component: typeof StoryRow | typeof StoryDetail, props: Record<string, unknown>, enabled = true) {
  const settings = makeDefaultSettings({ systemTheme: 'light' });
  settings.features.storyThumbnails = enabled;
  return mountComponent(component, {
    props,
    global: { provide: { [EXTENSION_SETTINGS_KEY as symbol]: reactive(settings) } },
  });
}

describe('story thumbnails', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows the resolved preview image in story rows', async () => {
    const { sendMessage, drawImage } = stubThumbnailLookup({ 'https://example.com/row': 'row-image' });
    const wrapper = mountWithThumbnails(StoryRow, { story: makeStory({ url: 'https://example.com/row' }) });
    await flushPromises();

    const thumbnail = wrapper.get('.story-thumbnail');
    expect(thumbnail.attributes('href')).toBe('https://example.com/row');
    expect(thumbnail.attributes('aria-hidden')).toBe('true');
    // Painted on a canvas: HN's CSP blocks cross-origin <img>.
    expect(thumbnail.find('img').exists()).toBe(false);
    const canvas = thumbnail.get('canvas').element as HTMLCanvasElement;
    expect([canvas.width, canvas.height]).toEqual([210, 156]);
    expect(drawImage).toHaveBeenCalledWith(expect.objectContaining({ label: 'row:row-image' }), 0, 0);
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ variant: 'row' }), expect.any(Function));
  });

  it('shows a text-post placeholder without a lookup for HN-internal posts', async () => {
    const { sendMessage } = stubThumbnailLookup({});
    const wrapper = mountWithThumbnails(StoryRow, { story: makeStory({ url: 'item?id=10', site: null }) });
    await flushPromises();

    expect(wrapper.get('.story-thumbnail').classes()).toContain('story-thumbnail--text');
    expect(wrapper.find('.story-thumbnail canvas').exists()).toBe(false);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('keeps the placeholder when the story has no preview image', async () => {
    stubThumbnailLookup({});
    const wrapper = mountWithThumbnails(StoryRow, { story: makeStory({ url: 'https://example.com/plain' }) });
    await flushPromises();

    expect(wrapper.find('.story-thumbnail canvas').exists()).toBe(false);
    expect(wrapper.get('.story-thumbnail').classes()).not.toContain('story-thumbnail--loading');
  });

  it('renders no thumbnails when the setting is off', async () => {
    const { sendMessage } = stubThumbnailLookup({});
    const wrapper = mountWithThumbnails(StoryRow, { story: makeStory({ url: 'https://example.com/off' }) }, false);
    await flushPromises();

    expect(wrapper.find('.story-thumbnail').exists()).toBe(false);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('shows a large link preview on item pages', async () => {
    const { drawImage } = stubThumbnailLookup({ 'https://www.example.com/detail/': 'detail-image' });
    const item = {
      id: '10',
      title: 'Example story',
      url: 'https://www.example.com/detail/',
      site: 'example.com',
      score: 1,
      author: 'dang',
      authorIsNew: false,
      age: '1 hour ago',
      ageTimestamp: '2026-04-06T00:01:00.000Z',
      ageLink: 'item?id=10',
      bodyHtml: null,
      pastUrl: null,
      isDead: false,
      isFlagged: false,
      isDeleted: false,
      hideAction: { kind: 'unavailable' },
      favoriteAction: { kind: 'unavailable' },
      flagAction: { kind: 'unavailable' },
      voteState: { kind: 'unavailable' },
    } as unknown as ItemDetail;
    const wrapper = mountWithThumbnails(StoryDetail, { item });
    await flushPromises();

    const preview = wrapper.get('.story-link-preview');
    expect(preview.attributes('href')).toBe('https://www.example.com/detail/');
    expect(preview.find('canvas').exists()).toBe(true);
    expect(drawImage).toHaveBeenCalledWith(expect.objectContaining({ label: 'preview:detail-image' }), 0, 0);
    expect(preview.get('.story-link-preview__url').text()).toBe('example.com/detail');
  });
});
