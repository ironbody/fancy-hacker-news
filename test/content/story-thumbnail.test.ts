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
import { RESOLVE_THUMBNAIL_MESSAGE_TYPE } from '@/utils/extension-messages';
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

function stubThumbnailLookup(thumbnails: Record<string, string | null>) {
  const sendMessage = vi.fn((message: { type: string; url: string }, callback: (response: unknown) => void) => {
    expect(message.type).toBe(RESOLVE_THUMBNAIL_MESSAGE_TYPE);
    callback({ ok: true, thumbnailUrl: thumbnails[message.url] ?? null });
  });
  vi.stubGlobal('chrome', { runtime: { sendMessage, lastError: undefined } });
  return sendMessage;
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
  });

  it('shows the resolved preview image in story rows', async () => {
    stubThumbnailLookup({ 'https://example.com/row': 'https://cdn.example.com/row.png' });
    const wrapper = mountWithThumbnails(StoryRow, { story: makeStory({ url: 'https://example.com/row' }) });
    await flushPromises();

    const thumbnail = wrapper.get('.story-thumbnail');
    expect(thumbnail.attributes('href')).toBe('https://example.com/row');
    expect(thumbnail.attributes('aria-hidden')).toBe('true');
    expect(thumbnail.get('img').attributes('src')).toBe('https://cdn.example.com/row.png');
    expect(thumbnail.get('img').attributes('referrerpolicy')).toBe('no-referrer');
  });

  it('shows a text-post placeholder without a lookup for HN-internal posts', async () => {
    const sendMessage = stubThumbnailLookup({});
    const wrapper = mountWithThumbnails(StoryRow, { story: makeStory({ url: 'item?id=10', site: null }) });
    await flushPromises();

    expect(wrapper.get('.story-thumbnail').classes()).toContain('story-thumbnail--text');
    expect(wrapper.find('.story-thumbnail img').exists()).toBe(false);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('falls back to the placeholder when the image fails to load', async () => {
    stubThumbnailLookup({ 'https://example.com/broken': 'https://cdn.example.com/broken.png' });
    const wrapper = mountWithThumbnails(StoryRow, { story: makeStory({ url: 'https://example.com/broken' }) });
    await flushPromises();

    await wrapper.get('.story-thumbnail img').trigger('error');
    expect(wrapper.find('.story-thumbnail img').exists()).toBe(false);
  });

  it('renders no thumbnails when the setting is off', async () => {
    const sendMessage = stubThumbnailLookup({});
    const wrapper = mountWithThumbnails(StoryRow, { story: makeStory({ url: 'https://example.com/off' }) }, false);
    await flushPromises();

    expect(wrapper.find('.story-thumbnail').exists()).toBe(false);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('shows a large link preview on item pages', async () => {
    stubThumbnailLookup({ 'https://www.example.com/detail/': 'https://cdn.example.com/detail.png' });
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
    expect(preview.get('img').attributes('src')).toBe('https://cdn.example.com/detail.png');
    expect(preview.get('.story-link-preview__url').text()).toBe('example.com/detail');
  });
});
