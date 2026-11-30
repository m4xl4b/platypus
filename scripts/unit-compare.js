#!/usr/bin/env node
'use strict';
// Prove della guardia contro i peggioramenti (scripts/perf/compare.js, P6 di docs/plans/2.16-performance.md),
// con un giro finto del harness: niente da avviare. Si possono lanciare anche da sole.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

function run(ok) {
  console.log('guardia contro i peggioramenti (perf)');
  const { compare, markdown, MEASURES, InputError } = require('./perf/compare');

  // un giro come quello che scrive run.js: lo scenario busy con la sua mediana
  const median = { wsMB: { total: 500, renderer: 180 }, cpuPct: { total: 40, renderer: 15, gpu: 20 }, sseKBps: 8, eldP99Ms: 17 };
  const report = (mut = {}) => {
    const m = JSON.parse(JSON.stringify(median));
    for (const [k, v] of Object.entries(mut)) { const p = k.split('.'); let c = m; while (p.length > 1) c = c[p.shift()]; c[p[0]] = v; }
    return { stamp: 'x', machine: { cpu: 'cpu', cores: 2, os: 'os' }, scenarios: { busy: { ok: 1, phases: [{ name: 'busy', runs: 1, median: m }], refreshHz: 60 } } };
  };
  const ref = {
    worseBy: 0.5, default: 'local',
    profiles: {
      local: { scenario: 'busy', phase: 'busy', measures: { cpuTotalPct: 40, cpuRendererGpuPct: 35, wsTotalMB: 500, wsRendererMB: 180, sseKBps: 8, eldP99Ms: 17 } },
      ci: { scenario: 'busy', phase: 'busy', measures: null, warnAgainst: 'local' },
    },
  };

  const same = compare(report(), ref);
  ok(!same.failed && same.enforce && same.rows.length === 6 && same.rows.every(r => r.status === 'ok'), 'lo stesso giro del riferimento passa');
  ok(same.rows.find(r => r.key === 'cpuRendererGpuPct').cur === 35, 'CPU pagina + GPU = somma delle due mediane');

  const cpu = compare(report({ 'cpuPct.total': 64 }), ref); // +60%, 24 punti sopra la soglia minima di 10
  ok(cpu.failed && cpu.regressions.join() === 'cpuTotalPct', `+60% di CPU totale fa fallire (${cpu.regressions.join()})`);
  ok(!compare(report({ 'cpuPct.total': 59 }), ref).failed, '+47% di CPU totale passa (sotto il +50%)');

  // la soglia assoluta: +100% di SSE su 8 KB/s sono 8 KB/s, oltre i 2 di soglia; 1 → 2.5 KB/s (+150%) resta rumore
  ok(compare(report({ sseKBps: 16 }), ref).failed, 'SSE raddoppiato (8 → 16 KB/s) fa fallire');
  const tiny = JSON.parse(JSON.stringify(ref)); tiny.profiles.local.measures.sseKBps = 1;
  ok(!compare(report({ sseKBps: 2.5 }), tiny).failed, 'SSE 1 → 2.5 KB/s (+150% ma solo 1.5 KB/s) non fa fallire: la soglia minima');
  const floors = JSON.parse(JSON.stringify(tiny)); floors.floors = { sseKBps: 1 };
  ok(compare(report({ sseKBps: 2.5 }), floors).failed, 'le soglie minime del riferimento prevalgono su quelle predefinite');

  // migliorare non è mai un problema; una misura mancante sì
  ok(!compare(report({ 'wsMB.total': 200, 'cpuPct.total': 5 }), ref).failed, 'i miglioramenti passano');
  const miss = compare(report({ eldP99Ms: undefined }), ref);
  ok(miss.failed && miss.rows.find(r => r.key === 'eldP99Ms').status === 'missing', 'una misura che manca nel giro fa fallire');

  // un profilo senza numeri (la CI prima di avere i suoi): confronta per informazione e non blocca mai
  const warn = compare(report({ 'cpuPct.total': 400 }), ref, 'ci');
  ok(!warn.failed && !warn.enforce && warn.against === 'local' && warn.regressions.join() === 'cpuTotalPct', 'profilo senza numeri: solo avviso, anche con +900% di CPU');
  const md = markdown(warn, report(), path.join(ROOT, 'docs', 'plans', 'perf-reference.json'), 'perf-x.json');
  ok(/information only/.test(md) && /worse \(warning\)/.test(md) && /"cpuTotalPct": 400/.test(md), 'la tabella dice che è solo un avviso e dà i numeri nel formato del riferimento');

  let errs = 0;
  for (const [r, f, p] of [[{ scenarios: {} }, ref], [report(), ref, 'nessuno'], [{ scenarios: { busy: { ok: 0, failed: 1, phases: [] } } }, ref],
    [report(), { profiles: { local: { scenario: 'busy', measures: { boh: 1 } } }, default: 'local' }]]) {
    try { compare(r, f, p); } catch (e) { if (e instanceof InputError) errs++; }
  }
  ok(errs === 4, `errori di ingresso chiari: scenario assente, profilo assente, nessun giro riuscito, misura sconosciuta (${errs}/4)`);

  // il riferimento vero nel repository: si legge, ogni misura è conosciuta, ogni profilo è confrontabile
  const real = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'plans', 'perf-reference.json'), 'utf8'));
  const known = Object.values(real.profiles).every(p => !p.measures || Object.keys(p.measures).every(k => MEASURES[k] && typeof p.measures[k] === 'number'));
  ok(real.profiles[real.default] && real.profiles[real.default].measures && known && Object.values(real.profiles).every(p => p.measures || real.profiles[p.warnAgainst]),
    'docs/plans/perf-reference.json: profili e misure validi');

  // dalla riga di comando: una cartella (prende il perf-*.json più recente), i codici di uscita, --out
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'platypus-unit-compare-'));
  try {
    fs.writeFileSync(path.join(tmp, 'ref.json'), JSON.stringify(ref));
    fs.writeFileSync(path.join(tmp, 'perf-20260101-000000.json'), JSON.stringify(report({ 'cpuPct.total': 400 })));
    fs.writeFileSync(path.join(tmp, 'perf-20260102-000000.json'), JSON.stringify(report()));
    const cli = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'perf', 'compare.js'), ...a], { encoding: 'utf8' });
    const good = cli(tmp, '--ref', path.join(tmp, 'ref.json'), '--out', path.join(tmp, 'out', 'compare.md'));
    ok(good.status === 0 && /perf-20260102-000000\.json/.test(good.stdout) && fs.existsSync(path.join(tmp, 'out', 'compare.md')), `riga di comando: cartella → il giro più recente, uscita 0, --out scritto (${good.status})`);
    const badRun = cli(path.join(tmp, 'perf-20260101-000000.json'), '--ref', path.join(tmp, 'ref.json'));
    ok(badRun.status === 1 && /WORSE/.test(badRun.stdout), `riga di comando: peggioramento → uscita 1 (${badRun.status})`);
    const missing = cli(path.join(tmp, 'non-esiste.json'), '--ref', path.join(tmp, 'ref.json'));
    ok(missing.status === 2, `riga di comando: file assente → uscita 2 (${missing.status})`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

module.exports = { run };
if (require.main === module) { let bad = 0; run((c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; }); process.exit(bad ? 1 : 0); }
