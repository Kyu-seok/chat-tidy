#!/usr/bin/env node
// Fails when Platform endpoint paths appear outside the Adapters and their fakes.
// Spec #1: "each Platform's API knowledge lives only in its Adapter".
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const ENDPOINT = /\/backend-api\/|\/api\/organizations|chat_conversations|\/api\/auth\/session/;
const ALLOWED = [/^src\/platforms\//, /^src\/testing\/fake-[^/]+\.ts$/, /^src\/testing\/fixtures\//];

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.(ts|tsx)$/.test(name)) yield path;
  }
}

const leaks = [];
for (const path of files(join(ROOT, 'src'))) {
  const rel = relative(ROOT, path);
  if (ALLOWED.some((re) => re.test(rel))) continue;
  readFileSync(path, 'utf8').split('\n').forEach((line, i) => {
    if (ENDPOINT.test(line)) leaks.push(`${rel}:${i + 1}: ${line.trim()}`);
  });
}

if (leaks.length) {
  console.error('Platform endpoint paths found outside src/platforms/ and the fake Platforms:');
  for (const leak of leaks) console.error(`  ${leak}`);
  console.error('Export a matcher or helper from src/testing/fake-<platform>.ts and use that instead.');
  process.exit(1);
}
