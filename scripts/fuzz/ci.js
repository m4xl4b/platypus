#!/usr/bin/env node
'use strict';
// Short fuzz run for CI (2.18 security review, S5): about one minute on the two places where text from a repository
// or a session meets the engine's own code.
//   1. the transcript reader (src/core/sources.js + state.js): random broken, hostile and huge JSONL lines; it must
//      never throw, never take long, and the good line written after them must still arrive;
//   2. the engine's regular expressions (the functions of scripts/fuzz/redos.js) on adversarial strings: no call
//      may take longer than SLOW_MS.
//   node scripts/fuzz/ci.js [seconds]        default 60; FUZZ_SEED=<n> repeats a run
// It listens on no port and reads nothing of the user: home and data folders are fresh temporary folders
// (set by redos.js when it is loaded), removed at the end. Exit code 1 on the first failure, with the seed.

const fs = require('fs');
const path = require('path');
const { GEN, T, tmp } = require('./redos'); // sets the temporary home and data folder before the engine is loaded
const root = path.resolve(__dirname, '..', '..');
const core = p => require(path.join(root, 'src', 'core', p));

const SECONDS = Math.max(4, Number(process.argv[2]) || 60);
const SLOW_MS = 1500;      // one call to a regex function, input up to REGEX_LEN characters
const REGEX_LEN = 10000;
const POLL_MS = 3000;      // one read of the lines just written
const seed = Number(process.env.FUZZ_SEED) || (Date.now() % 2147483647) || 1;

// a small seeded generator (mulberry32): the same seed gives the same run
let a = seed >>> 0;
const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = n => Math.floor(rnd() * n);
const pick = list => list[int(list.length)];

function fail(what, detail) {
  console.error('fuzz: FAILED · ' + what + '\n  ' + detail + '\n  repeat with FUZZ_SEED=' + seed);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  process.exit(1);
}

// ---------------------------------------------------------------- 1 · transcript lines
const NAMES = ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty', '', ' ', '../..', 'a'.repeat(300)];
const junk = () => pick([
  () => null, () => 5, () => -1e308, () => true, () => [], () => ({}), () => [[[[[]]]]],
  () => pick(NAMES),
  () => 'x'.repeat(int(200000)),
  () => '\u0000\u001b[2J\u202e\u200b\ud800',
  () => pick(Object.values(GEN))(1 + int(4000)),
  () => ({ __proto__: null, constructor: { prototype: { polluted: 1 } } }),
  () => JSON.parse('{"a":'.repeat(200) + '1' + '}'.repeat(200)),
])();
const iso = () => pick([new Date().toISOString(), 'never', 0, null, '9999-99-99T99:99:99Z', new Date(0).toISOString()]);
function line(sid) {
  const tool = () => ({ type: 'tool_use', id: pick(['t1', junk()]), name: pick(['Bash', 'Read', 'Task', 'Agent', junk()]), input: pick([{ command: 'ls' }, { file_path: junk() }, { subagent_type: pick(NAMES), prompt: junk() }, junk()]) });
  const block = () => pick([() => ({ type: 'text', text: pick(['ok', junk()]) }), tool, () => ({ type: 'tool_result', tool_use_id: pick(['t1', junk()]), content: junk(), is_error: junk() }), junk])();
  const o = {
    type: pick(['user', 'assistant', 'system', 'summary', 'progress', junk()]),
    timestamp: iso(), sessionId: pick([sid, sid, junk()]), cwd: pick(['/p/proj', junk()]), gitBranch: pick(['main', junk()]),
    agentId: pick([undefined, 'a1', junk()]), isSidechain: pick([undefined, true, junk()]),
    message: pick([() => ({ role: pick(['user', 'assistant', junk()]), model: pick(['claude', junk()]), content: pick([() => 'ciao', () => [block(), block()], junk])(), usage: pick([{ input_tokens: 1, output_tokens: 2 }, { input_tokens: junk(), output_tokens: junk() }, junk()]) }), junk])(),
  };
  for (let i = int(3); i > 0; i--) o[pick(NAMES) || 'k'] = junk();
  let s;
  try { s = JSON.stringify(o); } catch { s = '{}'; }
  switch (int(8)) {
    case 0: return s.slice(0, int(s.length));                        // cut in the middle
    case 1: return pick(['null', '5', '"x"', '[]', 'true', '', '{', '}{', '[' .repeat(5000)]);
    case 2: return Buffer.concat([Buffer.from(s.slice(0, int(s.length))), Buffer.from([0xff, 0xfe, 0xc3, 0x28, 0xed, 0xa0, 0x80])]); // broken UTF-8
    default: return s;
  }
}

function transcripts(until) {
  const { TranscriptWatcher } = core('sources.js');
  const { OfficeState } = core('state.js');
  const base = path.join(tmp, 'claude'), pdir = path.join(base, 'projects', 'proj');
  fs.mkdirSync(pdir, { recursive: true });
  let rounds = 0, lines = 0, worst = 0;
  while (Date.now() < until) {
    const sid = 'sess-fuzz-' + String(rounds).padStart(6, '0');
    const f = path.join(pdir, sid + '.jsonl');
    const good = text => JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), sessionId: sid, cwd: '/p/proj', message: { role: 'user', content: text } }) + '\n';
    const st = new OfficeState({});
    const seen = [];
    const apply = st.applyTranscriptLine.bind(st);
    st.applyTranscriptLine = (s, ag, o, opt) => { const r = apply(s, ag, o, opt); seen.push(o); return r; };
    fs.writeFileSync(f, good('start'));
    const w = new TranscriptWatcher(st, { base });
    try {
      w.maybeTrack(f, false);
      const parts = [];
      const n = 1 + int(40);
      for (let i = 0; i < n; i++) { const l = line(sid); parts.push(Buffer.isBuffer(l) ? l : Buffer.from(l), Buffer.from('\n')); }
      const canary = 'canary ' + rounds;
      parts.push(Buffer.from(good(canary)));
      fs.appendFileSync(f, Buffer.concat(parts));
      const t0 = Date.now();
      w.pollTracked();
      const ms = Date.now() - t0;
      worst = Math.max(worst, ms);
      if (ms > POLL_MS) fail('transcript reader slow', n + ' lines read in ' + ms + ' ms (limit ' + POLL_MS + ')');
      if (!seen.some(o => o && o.message && o.message.content === canary)) fail('transcript reader lost a line', 'the good line after ' + n + ' fuzzed lines did not reach the state (round ' + rounds + ')');
      JSON.stringify(st.snapshot ? st.snapshot() : {}); // what goes to the page must still serialise
      lines += n;
    } catch (e) {
      fail('transcript reader threw', (e && e.stack || String(e)).split('\n').slice(0, 4).join('\n  ') + '\n  round ' + rounds);
    } finally {
      try { w.stop && w.stop(); } catch {}
      try { st.stop && st.stop(); } catch {}
      try { fs.rmSync(f, { force: true }); } catch {}
    }
    rounds++;
  }
  console.log('fuzz: transcripts · ' + rounds + ' rounds, ' + lines + ' lines, slowest read ' + worst + ' ms');
}

// ---------------------------------------------------------------- 2 · regular expressions
function regexes(until) {
  const fns = Object.keys(T), gens = Object.keys(GEN);
  let calls = 0, worst = 0, worstAt = '';
  while (Date.now() < until) {
    const fn = pick(fns);
    // one generator, or two glued together, with a little noise at the seams
    let s = GEN[pick(gens)](1 + int(REGEX_LEN));
    if (int(3) === 0) s = (s + pick([' ', '\n', '=', '"', "'", '']) + GEN[pick(gens)](1 + int(REGEX_LEN))).slice(0, REGEX_LEN);
    const t0 = process.hrtime.bigint();
    try { T[fn](s); } catch (e) { fail('regex function threw', fn + ' on ' + s.length + ' chars starting ' + JSON.stringify(s.slice(0, 40)) + ': ' + (e && e.message)); }
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    if (ms > worst) { worst = ms; worstAt = fn + ' (' + s.length + ' chars)'; }
    if (ms > SLOW_MS) fail('regex function slow', fn + ' took ' + ms.toFixed(0) + ' ms on ' + s.length + ' chars starting ' + JSON.stringify(s.slice(0, 40)) + ' (limit ' + SLOW_MS + ')');
    calls++;
  }
  console.log('fuzz: regexes · ' + calls + ' calls, slowest ' + worst.toFixed(0) + ' ms in ' + worstAt);
}

const start = Date.now();
console.log('fuzz: ' + SECONDS + ' s, seed ' + seed);
transcripts(start + SECONDS * 500);
regexes(start + SECONDS * 1000);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log('fuzz: nothing found');
process.exit(0);
