import { defineConfig } from 'wxt';

// Permissions are deliberately minimal (spec #1, "Platform and stack"):
// host access to the two Platforms, sidePanel, storage and notifications
// (the finish notification of a background Purge; no install warning). No `tabs`, no <all_urls>.
export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  imports: false,
  manifest: {
    name: 'ChatTidy',
    description: 'Select and delete many ChatGPT and Claude chats at once. Nothing leaves your browser.',
    permissions: ['sidePanel', 'storage', 'notifications'],
    host_permissions: ['https://claude.ai/*', 'https://chatgpt.com/*'],
    action: { default_title: 'Open ChatTidy' },
  },
});
