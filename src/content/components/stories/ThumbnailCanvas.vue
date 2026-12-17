<script setup lang="ts">
import { onMounted, useTemplateRef, watch } from 'vue';

// Paints an already-decoded image. Story thumbnails use a canvas rather than <img>
// because HN's Content-Security-Policy blocks images from other origins.
const props = defineProps<{ bitmap: ImageBitmap }>();

const canvas = useTemplateRef<HTMLCanvasElement>('canvas');

function paint() {
  const element = canvas.value;
  const context = element?.getContext('2d');
  if (!element || !context) {
    return;
  }
  element.width = props.bitmap.width;
  element.height = props.bitmap.height;
  context.drawImage(props.bitmap, 0, 0);
}

onMounted(paint);
watch(() => props.bitmap, paint);
</script>

<template>
  <canvas ref="canvas" class="thumbnail-canvas" aria-hidden="true" />
</template>

<style scoped lang="scss">
.thumbnail-canvas {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  animation: thumbnail-canvas-fade-in 0.2s ease;

  @media (prefers-reduced-motion: reduce) {
    animation: none;
  }
}

@keyframes thumbnail-canvas-fade-in {
  from {
    opacity: 0;
  }
}
</style>
