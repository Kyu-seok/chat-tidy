// @vitest-environment node
/// <reference types="node" />
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zip } from 'wxt';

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

  it('zips into one uploadable archive', async () => {
    expect(zips).toHaveLength(1);
    const archive = await readFile(zips[0]!);
    expect(archive.subarray(0, 2).toString()).toBe('PK');
    expect(archive.includes(Buffer.from('manifest.json'))).toBe(true);
  });
});

function quietLogger() {
  const noop = () => {};
  return { debug: noop, log: noop, info: noop, warn: noop, error: noop, fatal: noop, success: noop, level: 0 };
}
