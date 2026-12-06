#!/usr/bin/env node
// Pauses a busy Node process three times and prints its JS stack and the
// Vitest test it is in. Send the process SIGUSR1 first (`kill -USR1 <pid>`)
// to open its inspector. Usage: node scripts/debug/pause-worker.mjs [port]
// Found the #16 hang: a waitFor from a timed-out test, looping in the next one.

const port = process.argv[2] ?? '9229';
const [target] = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);

let nextId = 0;
const replies = new Map();
const scripts = new Map();
let onPaused;
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const id = ++nextId;
    replies.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });

ws.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (replies.has(message.id)) replies.get(message.id)(message);
  if (message.method === 'Debugger.scriptParsed') scripts.set(message.params.scriptId, message.params.url);
  if (message.method === 'Debugger.paused') onPaused(message.params);
};
await new Promise((resolve) => (ws.onopen = resolve));
await send('Debugger.enable');

const CONTEXT = `JSON.stringify({
  test: globalThis.expect?.getState?.().currentTestName,
  file: globalThis.expect?.getState?.().testPath,
  page: globalThis.document?.body?.textContent?.slice(0, 200),
})`;

for (let sample = 1; sample <= 3; sample++) {
  const paused = new Promise((resolve) => (onPaused = resolve));
  await send('Debugger.pause');
  const { callFrames } = await paused;
  console.log(`--- sample ${sample}`);
  for (const frame of callFrames.slice(0, 30)) {
    const { scriptId, lineNumber, columnNumber } = frame.location;
    console.log(`${frame.functionName || '<anonymous>'} ${scripts.get(scriptId)}:${lineNumber + 1}:${columnNumber + 1}`);
  }
  const context = await send('Debugger.evaluateOnCallFrame', {
    callFrameId: callFrames[0].callFrameId,
    expression: CONTEXT,
  });
  console.log('context', context.result?.result?.value);
  await send('Debugger.resume');
  await new Promise((resolve) => setTimeout(resolve, 300));
}
process.exit(0);
