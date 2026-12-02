#!/usr/bin/env node
'use strict';
// Guardia contro i peggioramenti (piano 2.16, P6): confronta le mediane di un giro del harness con un riferimento
// e fallisce solo per i peggioramenti grandi. La usa il job "Window · perf" della CI (.github/workflows/ci.yml).
//
//   node scripts/perf/compare.js <perf-….json | cartella> [opzioni]
//     <cartella>      prende il perf-*.json più recente che contiene (quello che scrive run.js con --out)
//     --ref FILE      il riferimento (predefinito docs/plans/perf-reference.json)
//     --profile NOME  il profilo del riferimento (predefinito: "default" del file); es. ci-windows
//     --out FILE      scrive anche lì la tabella in markdown (per l'artifact e il riepilogo della CI)
//
// Una misura è un peggioramento quando supera il riferimento di più di worseBy (0.5 = +50%) E la differenza
// assoluta supera la sua soglia minima (floor): così i numeri piccoli (es. 8 KB/s di SSE) non scattano per il rumore.
// Tutte le misure qui sono "più alto = peggio". Un profilo senza misure (measures: null) non blocca: confronta
// col profilo indicato in warnAgainst solo per informazione ed esce con 0.
// Uscita: 0 a posto (o solo avviso), 1 almeno un peggioramento o una misura mancante, 2 file o argomenti sbagliati.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const DEFAULT_REF = path.join(ROOT, 'docs', 'plans', 'perf-reference.json');

const sum = (...v) => v.every(x => typeof x === 'number') ? Math.round(v.reduce((a, b) => a + b, 0) * 100) / 100 : undefined;
const at = (o, p) => p.split('.').reduce((x, k) => x == null ? undefined : x[k], o);

// le misure che un riferimento può nominare: da dove si leggono nella mediana di una fase, e la soglia minima
// assoluta sotto la quale una differenza è rumore (stesse unità della misura)
const MEASURES = {
  cpuTotalPct: { label: 'CPU total, % of one core', get: m => at(m, 'cpuPct.total'), floor: 10, d: 1 },
  cpuRendererGpuPct: { label: 'CPU renderer + GPU, % of one core', get: m => sum(at(m, 'cpuPct.renderer'), at(m, 'cpuPct.gpu')), floor: 10, d: 1 },
  wsTotalMB: { label: 'Total working set, MB', get: m => at(m, 'wsMB.total'), floor: 50, d: 1 },
  wsRendererMB: { label: 'Renderer working set, MB', get: m => at(m, 'wsMB.renderer'), floor: 30, d: 1 },
  sseKBps: { label: 'SSE, KB/s', get: m => m.sseKBps, floor: 2, d: 2 },
  eldP99Ms: { label: 'Engine event-loop delay p99, ms', get: m => m.eldP99Ms, floor: 10, d: 1 },
  // solo motore (run.js --engine-only, scenario "engine"): il ripiego se la finestra non potesse girare in CI
  engineRssMB: { label: 'Engine RSS, MB', get: m => m.rssMB, floor: 30, d: 1 },
  engineCpuPct: { label: 'Engine CPU, % of one core', get: m => typeof m.cpuPct === 'number' ? m.cpuPct : undefined, floor: 2, d: 2 },
};

class InputError extends Error {}

function parseArgs(argv) {
  const o = { ref: DEFAULT_REF };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => { const v = argv[++i]; if (v == null) throw new InputError('manca il valore di ' + a); return v; };
    if (a === '--ref') o.ref = path.resolve(next());
    else if (a === '--profile') o.profile = next();
    else if (a === '--out') o.out = path.resolve(next());
    else if (a.startsWith('--')) throw new InputError('argomento sconosciuto: ' + a);
    else if (!o.run) o.run = path.resolve(a);
    else throw new InputError('un solo file del harness alla volta: ' + a);
  }
  if (!o.run) throw new InputError('uso: node scripts/perf/compare.js <perf-….json | cartella> [--ref FILE] [--profile NOME] [--out FILE]');
  return o;
}

// un file, o il perf-*.json più recente di una cartella (il nome porta data e ora, quindi basta l'ordine alfabetico)
function resolveRunFile(p) {
  let st;
  try { st = fs.statSync(p); } catch { throw new InputError('non trovo ' + p); }
  if (!st.isDirectory()) return p;
  const files = fs.readdirSync(p).filter(f => /^perf-.*\.json$/.test(f)).sort();
  if (!files.length) throw new InputError('nessun perf-*.json in ' + p);
  return path.join(p, files[files.length - 1]);
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new InputError(`non riesco a leggere ${file}: ${e.message}`); }
}

function pickProfile(ref, name) {
  const profiles = ref && ref.profiles;
  if (!profiles || typeof profiles !== 'object') throw new InputError('il riferimento non ha "profiles"');
  const n = name || ref.default;
  const p = profiles[n];
  if (!p) throw new InputError(`il riferimento non ha il profilo "${n}" (ci sono: ${Object.keys(profiles).join(', ')})`);
  return { name: n, profile: p };
}

// la mediana della fase che il profilo indica (predefinita: la prima dello scenario)
function phaseMedian(report, scenario, phase) {
  const s = report && report.scenarios && report.scenarios[scenario];
  if (!s) throw new InputError(`il giro non ha lo scenario "${scenario}" (ci sono: ${Object.keys((report && report.scenarios) || {}).join(', ') || 'nessuno'})`);
  if (!s.ok) throw new InputError(`lo scenario "${scenario}" non ha giri riusciti (${s.failed || 0} falliti, ${s.invalid || 0} non validi)`);
  const p = phase ? s.phases.find(x => x.name === phase) : s.phases[0];
  if (!p) throw new InputError(`lo scenario "${scenario}" non ha la fase "${phase}"`);
  return { median: p.median, runs: p.runs, scenarioInfo: s };
}

// il confronto vero e proprio, senza file: lo provano scripts/unit-compare.js
function compare(report, ref, profileName) {
  const worseBy = typeof ref.worseBy === 'number' ? ref.worseBy : 0.5;
  const floors = ref.floors || {};
  const { name, profile } = pickProfile(ref, profileName);
  let against = { name, profile }, enforce = true, note = null;
  if (!profile.measures) {
    if (!profile.warnAgainst) throw new InputError(`il profilo "${name}" non ha misure né warnAgainst`);
    against = pickProfile(ref, profile.warnAgainst);
    if (!against.profile.measures) throw new InputError(`il profilo "${against.name}" (warnAgainst) non ha misure`);
    enforce = false;
    note = `Profile "${name}" has no reference numbers yet: compared with "${against.name}" for information only, never failing.`;
  }
  const P = against.profile;
  const { median, runs, scenarioInfo } = phaseMedian(report, P.scenario, P.phase);
  const rows = [];
  for (const [key, refVal] of Object.entries(P.measures)) {
    const M = MEASURES[key];
    if (!M) throw new InputError(`misura sconosciuta nel riferimento: ${key}`);
    if (typeof refVal !== 'number') throw new InputError(`il riferimento di ${key} non è un numero`);
    const floor = typeof floors[key] === 'number' ? floors[key] : M.floor;
    const cur = M.get(median);
    const row = { key, label: M.label, d: M.d, ref: refVal, cur: typeof cur === 'number' ? cur : null, floor, limit: Math.max(refVal * (1 + worseBy), refVal + floor) };
    if (row.cur == null) row.status = 'missing';
    else {
      row.change = refVal ? (row.cur - refVal) / refVal : null;
      row.status = row.cur > refVal * (1 + worseBy) && row.cur - refVal > floor ? 'worse' : 'ok';
    }
    rows.push(row);
  }
  const bad = rows.filter(r => r.status !== 'ok');
  return {
    profile: name, against: against.name, enforce, note, worseBy, rows, runs,
    scenario: P.scenario, phase: P.phase || null,
    refreshHz: scenarioInfo.refreshHz ?? null,
    failed: enforce && bad.length > 0, regressions: bad.map(r => r.key),
  };
}

const fmt = (v, d) => v == null ? '—' : Number(v).toFixed(d);
function markdown(res, report, refFile, runFile) {
  const L = [];
  L.push(`# Platypus perf guard: ${res.scenario}${res.phase ? ' / ' + res.phase : ''}`, '');
  const m = (report && report.machine) || {};
  L.push(`- Run: \`${path.basename(runFile || '')}\` (${report && report.stamp}), ${res.runs ?? '?'} run(s); machine: ${m.cpu || '?'} (${m.cores || '?'} threads), ${m.os || '?'}; display ${res.refreshHz ?? '—'} Hz`);
  L.push(`- Reference: \`${path.relative(ROOT, refFile || '').split(path.sep).join('/') || refFile}\`, profile "${res.against}"${res.enforce ? '' : ' (information only)'}`);
  L.push(`- Rule: a measure fails when it is more than +${Math.round(res.worseBy * 100)}% above the reference and the difference is larger than its floor`);
  if (res.note) L.push(`- **${res.note}**`);
  L.push('', '| Measure | Reference | This run | Change | Fails above | Status |', '|---|---|---|---|---|---|');
  for (const r of res.rows) {
    const ch = r.change == null ? '—' : (r.change >= 0 ? '+' : '') + Math.round(r.change * 100) + '%';
    const st = r.status === 'ok' ? 'ok' : r.status === 'missing' ? (res.enforce ? '**MISSING**' : 'missing') : (res.enforce ? '**WORSE**' : 'worse (warning)');
    L.push(`| ${r.label} | ${fmt(r.ref, r.d)} | ${fmt(r.cur, r.d)} | ${ch} | ${fmt(r.limit, r.d)} | ${st} |`);
  }
  L.push('', res.failed ? `**Result: ${res.regressions.length} measure(s) worse than allowed: ${res.regressions.join(', ')}.**`
    : res.enforce ? 'Result: no big regression.' : `Result: not enforced${res.regressions.length ? ` (${res.regressions.length} measure(s) above the limit: ${res.regressions.join(', ')})` : ''}.`);
  // i numeri di questo giro nel formato del riferimento: per fissare un profilo (es. ci-windows) basta copiarli
  const measures = {};
  for (const r of res.rows) if (r.cur != null) measures[r.key] = r.cur;
  L.push('', 'This run in the reference format (to seed or refresh a profile):', '', '```json', JSON.stringify({ scenario: res.scenario, ...(res.phase ? { phase: res.phase } : {}), measures }, null, 2), '```');
  return L.join('\n') + '\n';
}

function main(argv) {
  const o = parseArgs(argv);
  const runFile = resolveRunFile(o.run);
  const report = readJson(runFile);
  const ref = readJson(o.ref);
  const res = compare(report, ref, o.profile);
  const md = markdown(res, report, o.ref, runFile);
  if (o.out) { fs.mkdirSync(path.dirname(o.out), { recursive: true }); fs.writeFileSync(o.out, md); }
  console.log(md);
  if (res.failed) console.error(`[perf] peggioramento oltre il +${Math.round(res.worseBy * 100)}%: ${res.regressions.join(', ')}`);
  else if (!res.enforce) console.log(`[perf] profilo "${res.profile}" senza numeri propri: solo avviso, nessun blocco`);
  else console.log('[perf] nessun peggioramento grande');
  return res.failed ? 1 : 0;
}

if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (e) { console.error('[perf] ' + (e && e.message || e)); process.exitCode = e instanceof InputError ? 2 : 1; }
}
module.exports = { compare, markdown, parseArgs, resolveRunFile, MEASURES, InputError, main };
