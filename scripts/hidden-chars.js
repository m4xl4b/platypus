#!/usr/bin/env node
'use strict';
// Hidden-character check (2.18 security review, SEC-MD-4): fails when a tracked text file holds characters that a
// reviewer cannot see and an agent or a compiler still reads: bidirectional controls, zero-width characters and
// Unicode tag characters. Markdown and role files steer agents, so hidden text there is an injection path.
//   node scripts/hidden-chars.js            checks every file tracked by git
//   node scripts/hidden-chars.js a.md b.js  checks only these files
// Allowed: a byte-order mark as the very first character of a file, and a zero-width joiner or a variation selector
// inside an emoji sequence. To write one of these characters on purpose in code, use an escape such as \u202E.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const BINARY = /\.(png|ico|icns|jpg|jpeg|gif|webp|woff2?|ttf|otf|onnx|zip|gz|pdf|wav|mp3|ogg)$/i;
// U+061C, U+200E/F and U+202A-E, U+2066-9: direction. U+200B-D, U+2060-4, U+FEFF, U+180E, U+00AD: no width.
// U+E0000-E007F: tags (invisible copies of ASCII).
const HIDDEN = /[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]|[\u{E0000}-\u{E007F}]/gu;
const EMOJI = /\p{Extended_Pictographic}|\uFE0F/u;

function scan(text) {
  const hits = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    HIDDEN.lastIndex = 0;
    let m;
    while ((m = HIDDEN.exec(line))) {
      const cp = m[0].codePointAt(0);
      if (cp === 0xFEFF && i === 0 && m.index === 0) continue; // byte-order mark at the start of the file
      // a zero-width joiner between two emoji (a family, a profession) is part of the picture
      if (cp === 0x200D && EMOJI.test(line.slice(Math.max(0, m.index - 2), m.index)) && EMOJI.test(line.slice(m.index + 1, m.index + 3))) continue;
      hits.push({ line: i + 1, col: m.index + 1, code: 'U+' + cp.toString(16).toUpperCase().padStart(4, '0') });
    }
  }
  return hits;
}

function tracked() {
  return execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(Boolean);
}

function check(files) {
  const bad = [];
  for (const f of files) {
    if (BINARY.test(f)) continue;
    let buf;
    try { buf = fs.readFileSync(path.join(ROOT, f)); } catch { continue; }
    if (buf.includes(0)) continue; // binary
    for (const h of scan(buf.toString('utf8'))) bad.push(f + ':' + h.line + ':' + h.col + ' ' + h.code);
  }
  return bad;
}

module.exports = { scan, check, tracked };

if (require.main === module) {
  const files = process.argv.length > 2 ? process.argv.slice(2) : tracked();
  const bad = check(files);
  if (bad.length) {
    console.error('Hidden characters in tracked files (bidirectional, zero-width or tag characters):');
    for (const b of bad) console.error('  ' + b);
    console.error('Remove them, or write them as an escape (\\uXXXX) where the code needs them.');
    process.exit(1);
  }
  console.log('hidden-chars: ' + files.length + ' files, nothing hidden');
}
