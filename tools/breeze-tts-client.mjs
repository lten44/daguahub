#!/usr/bin/env node
// Minimal local client for the Breeze TTS 2 service on 127.0.0.1:7861.
// Usage:
//   node breeze-tts-client.mjs --text "..." --out out.wav
//   node breeze-tts-client.mjs --text "..." --instruction "..." --out out.wav
//   node breeze-tts-client.mjs --text "..." --ref-audio ref.wav --ref-text "..." --out out.wav
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const get = (name, fallback = undefined) => {
  const i = args.indexOf(`--${name}`);
  if (i === -1) return fallback;
  return args[i + 1];
};

const text = get('text');
const out = get('out');
if (!text || !out) {
  console.error('usage: node breeze-tts-client.mjs --text TEXT --out OUT.wav [--instruction TEXT] [--ref-audio PATH --ref-text TEXT] [--seed N] [--cfg-scale N]');
  process.exit(2);
}

const refAudio = get('ref-audio');
const instruction = get('instruction');
const defaultCfg = refAudio && !instruction ? '1' : '4';
const body = {
  text,
  instruction: instruction || undefined,
  ref_audio: refAudio || undefined,
  ref_text: get('ref-text') || undefined,
  seed: Number(get('seed', '42')),
  cfg_scale: Number(get('cfg-scale', defaultCfg)),
};
for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k];

const base = get('url', 'http://127.0.0.1:7861');
const res = await fetch(`${base}/tts`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
if (!res.ok) {
  console.error(`HTTP ${res.status}: ${await res.text()}`);
  process.exit(1);
}
const buf = Buffer.from(await res.arrayBuffer());
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, buf);
console.log(`${out} ${buf.length} bytes sr=${res.headers.get('x-sample-rate')} dur=${res.headers.get('x-duration')}`);
