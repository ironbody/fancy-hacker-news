<script setup lang="ts">
import { Briefcase, Link2, TextQuote } from 'lucide-vue-next';
import { computed, ref } from 'vue';
import { useNewTabLinkAttrs } from '@/content/composables/link-targets';
import { toThumbnailLookupUrl, useStoryThumbnail } from '@/content/composables/story-thumbnail';

const props = defineProps<{
  /** Where the thumbnail links to: the story URL, or the item page for text posts. */
  href: string;
  /** The story's external URL, null for text posts. */
  url: string | null;
  isJob?: boolean;
}>();

const { state, markBroken } = useStoryThumbnail(() => props.url);
const linkAttrs = useNewTabLinkAttrs(() => props.href);
const readySrc = ref<string | null>(null);
const isTextPost = computed(() => toThumbnailLookupUrl(props.url) === null);
const placeholderIcon = computed(() => {
  if (props.isJob) {
    return Briefcase;
  }
  return isTextPost.value ? TextQuote : Link2;
});
</script>

<template>
  <!-- Decorative duplicate of the title link, so keep it out of the tab order and accessibility tree. -->
  <a
    :href="href"
    class="story-thumbnail"
    :class="{
      'story-thumbnail--loading': state.status === 'loading',
      'story-thumbnail--loaded': state.status === 'loaded',
      'story-thumbnail--text': isTextPost,
    }"
    tabindex="-1"
    aria-hidden="true"
    v-bind="linkAttrs"
  >
    <component :is="placeholderIcon" class="story-thumbnail__icon" />
    <img
      v-if="state.status === 'loaded'"
      :key="state.src"
      class="story-thumbnail__image"
      :class="{ 'story-thumbnail__image--ready': readySrc === state.src }"
      :src="state.src"
      alt=""
      loading="lazy"
      decoding="async"
      referrerpolicy="no-referrer"
      @load="readySrc = state.src"
      @error="markBroken"
    >
  </a>
</template>

<style scoped lang="scss">
.story-thumbnail {
  position: relative;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 70px;
  height: 52px;
  overflow: hidden;
  border-radius: 6px;
  border: 1px solid var(--color-border);
  background: var(--color-code-bg);
  color: var(--color-text-muted);
  text-decoration: none;

  &:hover {
    border-color: var(--color-accent-line);
  }

  &__icon {
    width: 22px;
    height: 22px;
    opacity: 0.55;
  }

  &--text &__icon {
    opacity: 0.45;
  }

  &--loading {
    background:
      linear-gradient(100deg, transparent 30%, var(--color-row-hover) 50%, transparent 70%) 0 0 / 300% 100%,
      var(--color-code-bg);
    animation: story-thumbnail-shimmer 1.4s ease-in-out infinite;

    .story-thumbnail__icon {
      opacity: 0.25;
    }

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }
  }

  &__image {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    opacity: 0;
    transition: opacity 0.2s ease;

    &--ready {
      opacity: 1;
    }
  }
}

@keyframes story-thumbnail-shimmer {
  from {
    background-position: 100% 0, 0 0;
  }

  to {
    background-position: 0 0, 0 0;
  }
}

@media (max-width: 640px) {
  .story-thumbnail {
    width: 60px;
    height: 46px;

    &__icon {
      width: 20px;
      height: 20px;
    }
  }
}
</style>
