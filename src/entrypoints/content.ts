import { defineContentScript } from 'wxt/utils/define-content-script';
import { realChrome } from '../chrome/real-chrome';
import { devLog } from '../dev-log';
import { startContentScript } from '../engine/content-script';

export default defineContentScript({
  // Keep in sync with CONTENT_SCRIPT_HOSTS (src/platforms/registry.ts).
  matches: ['https://claude.ai/*', 'https://chatgpt.com/*'],
  runAt: 'document_idle',
  main() {
    startContentScript({
      chrome: realChrome,
      page: { url: () => location.href, cookie: () => document.cookie },
      // Same-origin requests carrying the user's session (ADR-0001). Paths are
      // origin-relative, so nothing can be sent anywhere else (ADR-0002).
      reloadPage: () => location.reload(),
      devLog,
      request: (path, init) => fetch(new URL(path, location.origin), { credentials: 'include', ...init }),
    });
  },
});
