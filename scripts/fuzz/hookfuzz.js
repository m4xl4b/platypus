'use strict';
// Hook payload fuzzer (2.18 security review): posts out-of-format payloads to the hook endpoints of a LOCAL TEST instance
// and checks after each one that the instance still answers.
//   PLATYPUS_PORT=47900 PLATYPUS_DATA_DIR=<the instance's data folder> node scripts/fuzz/hookfuzz.js [/platypus-hook ...]
// The hooks go over TLS with the hook key of that data folder (SEC-HOOK-1), like the installed curl command.
// Never point it at the Platypus you use: it fills that instance with fake sessions. Port 47800 is refused.
const PORT = Number(process.env.PLATYPUS_PORT) || 47900;
if (PORT === 47800) { console.error('hookfuzz: refusing the default port 47800; start a test instance on another port'); process.exit(2); }
const http = require('http');
const { postHook } = require('../../src/core/secret');
const post = (p, body, ms = 15000) => new Promise(res => {
  const t0 = Date.now();
  const b = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  if (p.startsWith('/platypus-hook')) return postHook(PORT, p, b, undefined, { timeout: ms }).then(r => res({ s: r.status, ms: Date.now() - t0, n: r.body.length }), e => res({ s: 'ERR ' + e.message, ms: Date.now() - t0 }));
  const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method: 'POST', headers: { Host: '127.0.0.1:' + PORT, 'Content-Type': 'application/json', 'Content-Length': b.length }, timeout: ms }, rs => {
    let n = 0; rs.on('data', c => n += c.length); rs.on('end', () => res({ s: rs.statusCode, ms: Date.now() - t0, n }));
  });
  r.on('timeout', () => { r.destroy(); res({ s: 'TIMEOUT', ms: Date.now() - t0 }); });
  r.on('error', e => res({ s: 'ERR ' + e.code, ms: Date.now() - t0 }));
  r.end(b);
});
const alive = () => new Promise(res => http.get({ host: '127.0.0.1', port: PORT, path: '/', headers: { Host: '127.0.0.1:' + PORT }, timeout: 5000 }, r => { r.resume(); res(r.statusCode); }).on('error', e => res('DEAD ' + e.code)).on('timeout', function () { this.destroy(); res('HANG'); }));
const deep = n => '['.repeat(n) + ']'.repeat(n);
const deepObj = n => '{"a":'.repeat(n) + '1' + '}'.repeat(n);
const ev = (o) => ({ hook_event_name: 'PostToolUse', session_id: 'fz-1', cwd: '/tmp/fz', tool_name: 'Bash', tool_input: { command: 'ls' }, ...o });
const cases = [
  ['null', 'null'], ['array', '[]'], ['number', '5'], ['string', '"x"'], ['true', 'true'], ['bad json', '{'], ['empty', ''],
  ['proto', '{"__proto__":{"polluted":1},"hook_event_name":"PostToolUse","session_id":"fz-p"}'],
  ['proto nested', '{"hook_event_name":"PreToolUse","session_id":"fz-p","tool_input":{"__proto__":{"polluted2":1},"constructor":{"prototype":{"polluted3":1}}}}'],
  ['sid proto', ev({ session_id: '__proto__' })], ['sid constructor', ev({ session_id: 'constructor' })], ['sid toString', ev({ session_id: 'toString' })],
  ['agent proto', ev({ agent_id: '__proto__', session_id: 'fz-2' })],
  ['deep arr 5e4', deep(5e4)], ['deep obj 5e4', deepObj(5e4)], ['deep in input', '{"hook_event_name":"PreToolUse","session_id":"fz-d","tool_input":' + deepObj(3e4) + '}'],
  ['types1', ev({ session_id: 5, cwd: {}, tool_name: [], tool_input: 'str' })],
  ['types2', ev({ session_id: null, cwd: null, tool_name: null, tool_input: null })],
  ['types3', ev({ session_id: {}, cwd: [1], tool_name: { a: 1 }, tool_input: [1, 2] })],
  ['event num', { hook_event_name: 5, session_id: 'fz-3' }], ['event obj', { hook_event_name: {}, session_id: 'fz-3' }],
  ['cmd num', ev({ tool_input: { command: 5 } })], ['cmd arr', ev({ tool_input: { command: ['a'] } })], ['cmd obj', ev({ tool_input: { command: { toString: 1 } } })],
  ['file_path obj', ev({ tool_name: 'Write', tool_input: { file_path: { a: 1 } } })], ['file_path arr', ev({ tool_name: 'Edit', tool_input: { file_path: ['x'] } })],
  ['tool_response num', ev({ tool_response: 5 })], ['tool_response arr', ev({ tool_response: [1, null] })], ['tool_response null stdout', ev({ tool_response: { stdout: null, stderr: 5, is_error: 'x' } })],
  ['ctrl chars', ev({ cwd: '\u0000\u001b[2J\u202E', tool_input: { command: 'ls\u0000\r\n\u202E' }, session_id: 'fz\u0000x' })],
  ['lone surrogate', ev({ cwd: '\ud800', tool_input: { command: '\udc00x' } })],
  ['neg num', ev({ tool_response: { duration_ms: -1e308, exit_code: -1 }, tool_use_id: 1e999 })],
  ['huge str 1.9MB cmd', ev({ tool_input: { command: 'a'.repeat(1.9e6) } })],
  ['huge str 1.9MB cwd', ev({ cwd: '/' + 'a/'.repeat(0.95e6) })],
  ['huge sid 1.9MB', ev({ session_id: 's'.repeat(1.9e6) })],
  ['huge resp 1.9MB nl', ev({ tool_response: { stdout: 'at x (y:1:1)\n'.repeat(1.4e5) } })],
  ['huge resp err', ev({ tool_response: { stderr: 'Error: x '.repeat(2e5), is_error: true } })],
  ['many keys', JSON.stringify(Object.fromEntries(Array.from({ length: 1e5 }, (_, i) => ['k' + i, i])))],
  ['over cap 2.1MB', ev({ tool_input: { command: 'a'.repeat(2.1e6) } })],
];
(async () => {
  const targets = process.argv.slice(2).length ? process.argv.slice(2) : ['/platypus-hook', '/platypus-hook/feedback'];
  console.log('alive', await alive());
  for (const p of targets) for (const [name, body] of cases) {
    const r = await post(p, body);
    const a = await alive();
    console.log(p.padEnd(26), name.padEnd(26), JSON.stringify(r), a === 200 ? '' : 'ALIVE=' + a);
    if (a !== 200) { console.log('INSTANCE NOT ANSWERING - STOP'); process.exit(3); }
  }
  // also event-name sweep on feedback with huge sizes done above
  const r = await post('/api/state', '{}'); console.log('state post', JSON.stringify(r));
})();
