'use strict';
// ReDoS harness (2.18 security review): engine functions on adversarial inputs of growing length.
// Each case runs in a child process with an 8 s timeout. Only lines slower than 100 ms, failures or timeouts are printed.
//   node scripts/fuzz/redos.js
// Exits 1 when a case fails or times out.
// It never listens on a port; home and data folders are fresh temporary folders, removed at the end.
const path = require('path'), fs = require('fs'), os = require('os');
const root = path.resolve(__dirname, '..', '..');
const tmp = process.env.FUZZ_TMP || fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-fuzz-'));
const home = path.join(tmp, 'home'), data = path.join(tmp, 'data');
fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(data, { recursive: true });
for (const k of ['USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'CLAUDE_CONFIG_DIR']) process.env[k] = home;
process.env.PLATYPUS_DATA_DIR = data;
const core = p => require(path.join(root, 'src/core', p));
const GEN = {
  dashes: n => 'a-'.repeat(n / 2),
  dotsA: n => 'a.'.repeat(n / 2),
  quotes: n => "'".repeat(n),
  quotesTxt: n => "a'b ".repeat(n / 4),
  spaces: n => ' '.repeat(n),
  aaa: n => 'a'.repeat(n),
  digits: n => '1'.repeat(n),
  slash: n => 'a/'.repeat(n / 2),
  pw: n => 'password '.repeat(n / 9),
  eqs: n => 'x_'.repeat(n / 2) + '=',
  dashpw: n => '--' + 'a-'.repeat(n / 2) + ' ',
  begin: n => '-----BEGIN PRIVATE KEY-----'.repeat(n / 27),
  urls: n => 'a://'.repeat(n / 4),
  at: n => 'a@'.repeat(n / 2),
  atdot: n => 'a@a' + '.a'.repeat(n / 2),
  nl: n => 'at x (y:1:1)\n'.repeat(n / 13),
  atline: n => ' at ' + 'a '.repeat(n / 2),
  paren: n => 'at (' + '(a:'.repeat(n / 3),
  file: n => 'File "' + 'a'.repeat(n),
  iban: n => 'GB82 ' + 'WEST '.repeat(n / 5),
  ticks: n => '`a'.repeat(n / 2),
  backtick: n => '`' + 'a '.repeat(n / 2),
  fence: n => '```'.repeat(n / 3),
  sentence: n => 'fixed the file src/a.js. '.repeat(n / 25),
  dotdot: n => '. '.repeat(n / 2),
  win: n => 'C:' + String.fromCharCode(92) + ('a' + String.fromCharCode(92)).repeat(n / 2),
  mix: n => 'Error: x '.repeat(n / 9),
  cmd: n => 'git push --force ' .repeat(n / 17),
  subs: n => '$('.repeat(n / 2),
  braces: n => '{'.repeat(n),
  heredoc: n => 'cat <<EOF\n' + 'a\n'.repeat(n / 2),
  semis: n => 'a;'.repeat(n / 2),
  pipes: n => 'a|'.repeat(n / 2),
  rm: n => 'rm -rf ' + '/a'.repeat(n / 2),
  ps: n => 'Remove-Item ' + '-Recurse '.repeat(n / 9),
  sqlq: n => "select '" + "''".repeat(n / 2),
  sqlc: n => 'select ' + '/*'.repeat(n / 2),
  sqlsp: n => 'delete ' + 'from '.repeat(n / 5),
};
const LENS = [1e3, 1e4, 1e5];
const T = {
  scrub: (s) => core('store/privacy.js').scrub(s),
  excerpt: (s) => core('store/privacy.js').excerpt(s),
  errorExcerpt: (s) => core('surprise.js').errorExcerpt(s),
  classifyFailure: (s) => core('surprise.js').classifyFailure(s, 'npm test'),
  extractErrorRefs: (s) => core('surprise.js').extractErrorRefs(s, '/proj', '/proj'),
  errorPattern: (s) => core('bottega.js').errorPattern(s),
  describeBash: (s) => core('describe.js').describeTool('Bash', { command: s }),
  describeAll: (s) => { const d = core('describe.js'); for (const n of ['Read', 'Grep', 'WebFetch', 'Task']) d.describeTool(n, { file_path: s, pattern: s, url: s, description: s }); },
  pathsInReply: (s) => core('grounding.js').pathsInReply(s),
  extractClaims: (s) => core('grounding.js').extractClaims(s),
  cmdShape: (s) => core('search.js').cmdShape(s),
  classifyBash: (s) => core('risk.js').classify({ tool: 'Bash', input: { command: s }, cwd: '/proj', root: '/proj', home: '/home/u' }),
  classifyPS: (s) => core('risk.js').classify({ tool: 'PowerShell', input: { command: s }, cwd: 'C:/proj', root: 'C:/proj', home: 'C:/Users/u' }),
  classifyMcp: (s) => core('risk.js').classify({ tool: 'mcp__db__query', input: { query: s }, cwd: '/proj' }),
  classifyWrite: (s) => core('risk.js').classify({ tool: 'Write', input: { file_path: s }, cwd: '/proj', root: '/proj', home: '/home/u' }),
  sameCmd: (s) => { const b = core('bottega.js'); b.cmdCore && b.cmdCore(s); b.sameCmd(s, s + 'x'); },
  boxes: (s) => core('compare/loop.js').boxes(s),
};
const t = process.argv[3] && process.argv[4];
// required by scripts/fuzz/ci.js (the short run in CI): only the generators and the functions
if (require.main !== module) {
  module.exports = { GEN, T, tmp };
} else if (!t) {  // parent: spawn each case with a hard timeout
  const { spawnSync } = require('child_process');
  const names = Object.keys(T), res = [];
  for (const tn of names) for (const g of Object.keys(GEN)) {
    const row = [];
    let slow = false;
    for (const L of LENS) {
      if (slow) { row.push('-'); continue; }
      const r = spawnSync(process.execPath, [__filename, tn, g, String(L)], { timeout: 8000, env: { ...process.env, FUZZ_TMP: tmp }, encoding: 'utf8' });
      if (r.error || r.status !== 0) { row.push(r.error ? 'TIMEOUT>8s' : 'ERR:' + (r.stderr || '').split('\n')[0].slice(0, 60)); slow = true; continue; }
      const ms = parseFloat(r.stdout.trim());
      row.push(ms.toFixed(0) + 'ms');
      if (ms > 1500) slow = true;
    }
    const interesting = row.some(x => /TIMEOUT|ERR/.test(x) || parseFloat(x) > 100);
    if (row.some(x => /TIMEOUT|ERR/.test(x))) process.exitCode = 1;
    if (interesting) console.log(tn.padEnd(16), g.padEnd(10), row.join('  '));
  }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
} else {
  const s = GEN[process.argv[3]](Number(process.argv[4]));
  const f = T[process.argv[2]];
  const t0 = process.hrtime.bigint();
  try { f(s); } catch (e) { console.error(String(e && e.message)); process.exit(2); }
  console.log(Number(process.hrtime.bigint() - t0) / 1e6);
}
