import type { PageContext, PlatformAdapter, RequestFn } from './adapter';
import { createChatGptAdapter } from './chatgpt/chatgpt-adapter';
import { createClaudeAdapter } from './claude/claude-adapter';

/**
 * Every supported Platform. Adding a Platform = one entry here (plus its
 * Adapter); the engine and panel need no changes.
 */
export interface PlatformEntry {
  /** Hostnames the content script runs on for this Platform. */
  hosts: string[];
  create(page: PageContext, request: RequestFn): PlatformAdapter;
}

export const platforms: PlatformEntry[] = [
  { hosts: ['claude.ai'], create: createClaudeAdapter },
  { hosts: ['chatgpt.com'], create: createChatGptAdapter },
];

/** Hosts the content script is injected into (host permissions cover chatgpt.com too). */
export const CONTENT_SCRIPT_HOSTS = ['claude.ai', 'chatgpt.com'];

export function adapterForPage(page: PageContext, request: RequestFn): PlatformAdapter | null {
  const host = new URL(page.url()).hostname;
  const entry = platforms.find((p) => p.hosts.includes(host));
  return entry ? entry.create(page, request) : null;
}
