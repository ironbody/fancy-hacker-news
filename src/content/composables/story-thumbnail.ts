import type { MaybeRefOrGetter } from 'vue';
import type { ResolveThumbnailResponse } from '@/utils/extension-messages';
import { computed, ref, toValue, watch } from 'vue';
import { useExtensionSettings } from '@/state/settings-context';
import { makeResolveThumbnailMessage } from '@/utils/extension-messages';
import { isThumbnailCandidateUrl } from '@/utils/thumbnails';

export type StoryThumbnailState
  = | { status: 'loading' }
    | { status: 'loaded'; src: string }
    | { status: 'none' };

// One lookup per URL per page view, shared by every component that shows it.
const lookups = new Map<string, Promise<string | null>>();

function requestThumbnail(url: string): Promise<string | null> {
  let lookup = lookups.get(url);
  if (!lookup) {
    lookup = new Promise((resolve) => {
      if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
        resolve(null);
        return;
      }

      try {
        chrome.runtime.sendMessage(makeResolveThumbnailMessage(url), (response?: ResolveThumbnailResponse) => {
          resolve(!chrome.runtime.lastError && response?.ok ? response.thumbnailUrl : null);
        });
      } catch {
        // The extension context is gone after an update or reload.
        resolve(null);
      }
    });
    lookups.set(url, lookup);
  }
  return lookup;
}

/** Absolute http(s) story URL, or null for text posts and HN-internal links. */
export function toThumbnailLookupUrl(href: string | null | undefined): string | null {
  if (!href) {
    return null;
  }
  const absolute = URL.parse(href, location.href)?.href;
  return absolute && isThumbnailCandidateUrl(absolute) ? absolute : null;
}

export function useStoryThumbnail(href: MaybeRefOrGetter<string | null | undefined>) {
  const settings = useExtensionSettings();
  const lookupUrl = computed(() => settings.features.storyThumbnails ? toThumbnailLookupUrl(toValue(href)) : null);
  const state = ref<StoryThumbnailState>({ status: 'none' });

  watch(lookupUrl, (url) => {
    if (!url) {
      state.value = { status: 'none' };
      return;
    }

    state.value = { status: 'loading' };
    requestThumbnail(url).then((src) => {
      if (lookupUrl.value === url) {
        state.value = src ? { status: 'loaded', src } : { status: 'none' };
      }
    });
  }, { immediate: true });

  /** Call when the image itself fails to load so the placeholder shows instead. */
  function markBroken() {
    state.value = { status: 'none' };
  }

  return { enabled: computed(() => settings.features.storyThumbnails), state, markBroken };
}
