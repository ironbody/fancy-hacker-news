import { describe, expect, it, vi } from 'vitest';
import { extractThumbnailFromHtml, fetchThumbnail, isThumbnailCandidateUrl, thumbnailFromUrl } from '@/utils/thumbnails';

const PAGE_URL = 'https://example.com/posts/hello';

describe('extractThumbnailFromHtml', () => {
  it('prefers og:image over twitter:image', () => {
    const html = `<html><head>
      <meta name="twitter:image" content="https://cdn.example.com/twitter.png">
      <meta property="og:image" content="https://cdn.example.com/og.png">
    </head><body></body></html>`;

    expect(extractThumbnailFromHtml(html, PAGE_URL)).toBe('https://cdn.example.com/og.png');
  });

  it('handles reversed attribute order, single quotes and entities', () => {
    const html = `<head><meta content='/img/card.png?a=1&amp;b=2' property='og:image' /></head>`;

    expect(extractThumbnailFromHtml(html, PAGE_URL)).toBe('https://example.com/img/card.png?a=1&b=2');
  });

  it('resolves relative images against <base href>', () => {
    const html = `<head><base href="https://static.example.org/site/"><meta property="og:image" content="card.jpg"></head>`;

    expect(extractThumbnailFromHtml(html, PAGE_URL)).toBe('https://static.example.org/site/card.jpg');
  });

  it('falls back to link rel=image_src', () => {
    const html = `<head><link rel="image_src" href="//cdn.example.com/fallback.jpg"></head>`;

    expect(extractThumbnailFromHtml(html, PAGE_URL)).toBe('https://cdn.example.com/fallback.jpg');
  });

  it('ignores images declared after </head> and non-http schemes', () => {
    const html = `<head><meta property="og:image" content="javascript:alert(1)"></head>
      <body><meta property="og:image" content="https://cdn.example.com/body.png"></body>`;

    expect(extractThumbnailFromHtml(html, PAGE_URL)).toBeNull();
  });
});

describe('thumbnailFromUrl', () => {
  it('derives YouTube thumbnails without fetching', () => {
    expect(thumbnailFromUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
    expect(thumbnailFromUrl('https://youtu.be/dQw4w9WgXcQ?t=10')).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  });

  it('uses direct image links as their own thumbnail', () => {
    expect(thumbnailFromUrl('https://example.com/a/photo.JPG')).toBe('https://example.com/a/photo.JPG');
    expect(thumbnailFromUrl('https://example.com/a/page.html')).toBeNull();
  });
});

describe('isThumbnailCandidateUrl', () => {
  it('accepts external http(s) links only', () => {
    expect(isThumbnailCandidateUrl('https://example.com')).toBe(true);
    expect(isThumbnailCandidateUrl('https://news.ycombinator.com/item?id=1')).toBe(false);
    expect(isThumbnailCandidateUrl('file:///etc/passwd')).toBe(false);
    expect(isThumbnailCandidateUrl('item?id=1')).toBe(false);
  });
});

describe('fetchThumbnail', () => {
  it('reads the page head without cookies', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      '<head><meta property="og:image" content="/og.png"></head>',
      { headers: { 'content-type': 'text/html; charset=utf-8' } },
    ));

    await expect(fetchThumbnail(PAGE_URL, fetchMock)).resolves.toBe('https://example.com/og.png');
    expect(fetchMock).toHaveBeenCalledWith(PAGE_URL, expect.objectContaining({ credentials: 'omit' }));
  });

  it('returns null for non-HTML documents', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('%PDF', { headers: { 'content-type': 'application/pdf' } }));

    await expect(fetchThumbnail('https://example.com/paper', fetchMock)).resolves.toBeNull();
  });
});
