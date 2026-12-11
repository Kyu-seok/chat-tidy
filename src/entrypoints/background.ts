import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { startPurgeTracker } from '../background/purge-tracker';
import { realChrome } from '../chrome/real-chrome';
import { devLog } from '../dev-log';

export default defineBackground(() => {
  // Clicking the toolbar icon opens the side panel.
  void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  // Progress badge and finish notification for Purges in Platform tabs.
  startPurgeTracker(realChrome, devLog);
});
