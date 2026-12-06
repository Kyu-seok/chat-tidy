// @vitest-environment node
/// <reference types="node" />
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, zip } from 'wxt';

// The production build, zipped for the Chrome Web Store (ticket #11). Built once
// into a throwaway folder, so the real .output is left alone.
let outDir: string;
let zips: string[];
let manifest: Record<string, unknown>;

beforeAll(async () => {
  outDir = await mkdtemp(join(tmpdir(), 'chattidy-release-'));
  zips = await zip({ root: process.cwd(), outDir, logger: quietLogger() });
  manifest = JSON.parse(await readFile(join(outDir, 'chrome-mv3', 'manifest.json'), 'utf8'));
}, 120_000);

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true });
});

describe('the production build', () => {
  it('asks only for sidePanel, storage and notifications', () => {
    expect([...(manifest.permissions as string[])].sort()).toEqual(['notifications', 'sidePanel', 'storage']);
    expect(manifest).not.toHaveProperty('optional_permissions');
  });

  it('has host access to chatgpt.com and claude.ai only', () => {
    expect([...(manifest.host_permissions as string[])].sort()).toEqual(['https://chatgpt.com/*', 'https://claude.ai/*']);
    expect(manifest).not.toHaveProperty('optional_host_permissions');
    const scripts = manifest.content_scripts as { matches: string[] }[];
    expect(scripts.flatMap((s) => s.matches).sort()).toEqual(['https://chatgpt.com/*', 'https://claude.ai/*']);
  });

  it('ships icons at every size the Web Store and toolbar use', async () => {
    const icons = manifest.icons as Record<string, string>;
    expect(Object.keys(icons).sort()).toEqual(['128', '16', '32', '48']);
    for (const [size, path] of Object.entries(icons)) {
      const png = await readFile(join(outDir, 'chrome-mv3', path));
      // PNG width and height live at bytes 16–23 of the IHDR chunk.
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([Number(size), Number(size)]);
    }
  });

  it('logs nothing to the console under the live build\'s [ChatTidy] prefix', async () => {
    expect(await filesContaining(join(outDir, 'chrome-mv3'), LIVE_LOG_PREFIX)).toEqual([]);
  });

  it('zips into one uploadable archive', async () => {
    expect(zips).toHaveLength(1);
    const archive = await readFile(zips[0]!);
    expect(archive.subarray(0, 2).toString()).toBe('PK');
    expect(archive.includes(Buffer.from('manifest.json'))).toBe(true);
  });
});

describe('the live build (npm run build:live)', () => {
  it('logs from the content script and the background worker', async () => {
    const liveDir = await mkdtemp(join(tmpdir(), 'chattidy-live-'));
    try {
      await build({ root: process.cwd(), mode: 'live', outDir: liveDir, logger: quietLogger() });
      const logging = await filesContaining(liveDir, LIVE_LOG_PREFIX);
      expect(logging.map((f) => f.replace(/^.*?chrome-mv3[^/]*\//, '')).sort()).toEqual([
        'background.js',
        'content-scripts/content.js',
      ]);
    } finally {
      await rm(liveDir, { recursive: true, force: true });
    }
  }, 120_000);
});

// The prefix the live build logs under (src/dev-log.ts). Literal here, so a
// renamed prefix fails the live-build test rather than passing the store one.
const LIVE_LOG_PREFIX = '[ChatTidy]';

async function filesContaining(dir: string, text: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(js|html)$/.test(entry.name)) continue;
    const path = join(entry.parentPath, entry.name);
    if ((await readFile(path, 'utf8')).includes(text)) found.push(path);
  }
  return found;
}

function quietLogger() {
  const noop = () => {};
  return { debug: noop, log: noop, info: noop, warn: noop, error: noop, fatal: noop, success: noop, level: 0 };
}
