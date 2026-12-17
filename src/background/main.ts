import type { ThumbnailVariant } from './thumbnail-image';
import type { LoadThumbnailResponse, OpenSettingsResponse, RequestHnActionResponse } from '@/utils/extension-messages';
import { createLogger } from '@/debug';
import { LOAD_THUMBNAIL_MESSAGE_TYPE, OPEN_SETTINGS_MESSAGE, REQUEST_HN_ACTION_MESSAGE_TYPE } from '@/utils/extension-messages';
import { isHnUrl, requestHnAction } from '@/utils/hn-action-request';
import { isThumbnailCandidateUrl } from '@/utils/thumbnails';
import { isThumbnailVariant } from './thumbnail-image';
import { loadThumbnail } from './thumbnail-service';

const logger = createLogger('background');

function openSettingsPage(sendResponse: (response: OpenSettingsResponse) => void) {
  // Firefox's callback-style chrome namespace may not return a promise.
  Promise.resolve(chrome.runtime.openOptionsPage()).then(
    () => sendResponse({ ok: true }),
    (error: Error) => {
      logger.warn('Failed to open settings page', error);
      sendResponse({ ok: false, error: error.message });
    },
  );
}

function requestHnActionFromBackground(url: string, sendResponse: (response: RequestHnActionResponse) => void) {
  requestHnAction(url).then(
    result => sendResponse({ ok: true, result }),
    (error: Error) => {
      logger.warn('Failed to request HN action', error);
      sendResponse({ ok: false, error: error.message });
    },
  );
}

function loadThumbnailFromBackground(
  url: string,
  variant: ThumbnailVariant,
  sendResponse: (response: LoadThumbnailResponse) => void,
) {
  loadThumbnail(url, variant).then(
    image => sendResponse({ ok: true, image }),
    (error: Error) => sendResponse({ ok: false, error: error.message }),
  );
}

chrome.runtime.onMessage.addListener((message: { type?: unknown; url?: unknown; variant?: unknown } | undefined, _sender, sendResponse) => {
  if (message?.type === OPEN_SETTINGS_MESSAGE.type) {
    openSettingsPage(sendResponse);
    return true;
  }

  if (message?.type === REQUEST_HN_ACTION_MESSAGE_TYPE && typeof message.url === 'string' && isHnUrl(message.url)) {
    requestHnActionFromBackground(message.url, sendResponse);
    return true;
  }

  if (
    message?.type === LOAD_THUMBNAIL_MESSAGE_TYPE
    && typeof message.url === 'string'
    && isThumbnailCandidateUrl(message.url)
    && isThumbnailVariant(message.variant)
  ) {
    loadThumbnailFromBackground(message.url, message.variant, sendResponse);
    return true;
  }

  return false;
});
