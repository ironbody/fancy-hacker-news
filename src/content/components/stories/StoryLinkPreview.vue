<script setup lang="ts">
import { ExternalLink } from 'lucide-vue-next';
import { computed, ref } from 'vue';
import { useNewTabLinkAttrs } from '@/content/composables/link-targets';
import { toThumbnailLookupUrl, useStoryThumbnail } from '@/content/composables/story-thumbnail';

const props = defineProps<{
  url: string | null;
  title: string | null;
}>();

const { state, markBroken } = useStoryThumbnail(() => props.url);
const linkAttrs = useNewTabLinkAttrs(() => props.url);
const readySrc = ref<string | null>(null);
const imageSrc = computed(() => state.value.status === 'loaded' ? state.value.src : null);
const displayUrl = computed(() => {
  const url = URL.parse(toThumbnailLookupUrl(props.url) ?? '');
  if (!url) {
    return props.url ?? '';
  }
  const path = `${url.pathname}${url.search}`.replace(/\/$/, '');
  return `${url.hostname.replace(/^www\./, '')}${path}`;
});
</script>

<template>
  <a
    v-if="imageSrc && url"
    :href="url"
    class="story-link-preview"
    :class="{ 'story-link-preview--ready': readySrc === imageSrc }"
    :aria-label="title ? `Open ${title}` : 'Open link'"
    v-bind="linkAttrs"
  >
    <span class="story-link-preview__frame">
      <img
        :key="imageSrc"
        class="story-link-preview__image"
        :src="imageSrc"
        alt=""
        decoding="async"
        referrerpolicy="no-referrer"
        @load="readySrc = imageSrc"
        @error="markBroken"
      >
    </span>
    <span class="story-link-preview__caption">
      <span class="story-link-preview__url">{{ displayUrl }}</span>
      <ExternalLink class="story-link-preview__icon" aria-hidden="true" />
    </span>
  </a>
</template>

<style scoped lang="scss">
.story-link-preview {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 560px;
  margin-top: 12px;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface);
  color: var(--color-text-muted);
  text-decoration: none;
  opacity: 0;
  transition:
    opacity 0.2s ease,
    border-color 0.15s ease,
    box-shadow 0.15s ease;

  &--ready {
    opacity: 1;
  }

  &:hover {
    border-color: var(--color-accent-line);
    box-shadow: var(--shadow-elevation);
    text-decoration: none;

    .story-link-preview__url {
      color: var(--color-text);
    }
  }

  &__frame {
    display: block;
    aspect-ratio: 1.91 / 1;
    max-height: 320px;
    overflow: hidden;
    background: var(--color-code-bg);
    border-bottom: 1px solid var(--color-border);
  }

  &__image {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  &__caption {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    font-size: 0.82rem;
    line-height: 1.3;
  }

  &__url {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__icon {
    flex: 0 0 auto;
    width: 14px;
    height: 14px;
  }
}

@media (max-width: 640px) {
  .story-link-preview {
    margin-top: 10px;
    max-width: none;
  }
}
</style>
