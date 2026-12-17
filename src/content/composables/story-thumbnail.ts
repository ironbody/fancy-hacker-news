import type { MaybeRefOrGetter } from 'vue';
import type { EncodedThumbnail, ThumbnailVariant } from '@/background/thumbnail-image';
import type { LoadThumbnailResponse } from '@/utils/extension-messages';
import { computed, shallowRef, toValue, watch } from 'vue';
import { useExtensionSettings } from '@/state/settings-context';
import { makeLoadThumbnailMessage } from '@/utils/extension-messages';
import { isThumbnailCandidateUrl } from '@/utils/thumbnails';

export type StoryThumbnailState
  = | { status: 'loading' }
    | { status: 'loaded'; bitmap: ImageBitmap }
    | { status: 'none' };

// One lookup per story and size per page view, shared by every component that shows it.
const lookups = new Map<string, Promise<ImageBitmap | null>>();

function requestEncodedThumbnail(url: string, variant: ThumbnailVariant): Promise<EncodedThumbnail | null> {
  return new Promise((resolve) => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      resolve(null);
      return;
    }

    try {
      chrome.runtime.sendMessage(makeLoadThumbnailMessage(url, variant), (response?: LoadThumbnailResponse) => {
        resolve(!chrome.runtime.lastError && response?.ok ? response.image : null);
      });
    } catch {
      // The extension context is gone after an update or reload.
      resolve(null);
    }
  });
}

// HN's CSP (img-src 'self') blocks cross-origin <img> and data:/blob: URLs, so the
// bytes are decoded here and painted onto a canvas instead.
async function decodeThumbnail(image: EncodedThumbnail): Promise<ImageBitmap> {
  const binary = atob(image.data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return createImageBitmap(new Blob([bytes], { type: image.type }));
}

function loadThumbnailBitmap(url: string, variant: ThumbnailVariant): Promise<ImageBitmap | null> {
  const key = `${variant} ${url}`;
  let lookup = lookups.get(key);
  if (!lookup) {
    lookup = requestEncodedThumbnail(url, variant)
      .then(image => image ? decodeThumbnail(image) : null)
      .catch(() => null);
    lookups.set(key, lookup);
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

export function useStoryThumbnail(href: MaybeRefOrGetter<string | null | undefined>, variant: ThumbnailVariant) {
  const settings = useExtensionSettings();
  const lookupUrl = computed(() => settings.features.storyThumbnails ? toThumbnailLookupUrl(toValue(href)) : null);
  const state = shallowRef<StoryThumbnailState>({ status: 'none' });

  watch(lookupUrl, (url) => {
    if (!url) {
      state.value = { status: 'none' };
      return;
    }

    state.value = { status: 'loading' };
    loadThumbnailBitmap(url, variant).then((bitmap) => {
      if (lookupUrl.value === url) {
        state.value = bitmap ? { status: 'loaded', bitmap } : { status: 'none' };
      }
    });
  }, { immediate: true });

  return { state };
}
