'use strict';
// L'impronta di una sessione (2.21, K1): gli agenti e le skill definiti, cioè l'insieme chiuso dei nomi che si
// possono tenere (CMP-PRIV-3). Un nome che arriva dall'input di uno strumento (subagent_type di Agent, skill di Skill)
// si tiene solo se sta qui; altrimenti diventa 'other'. Serve a context (C3), harness (H1, H5) e loop (L3).
//
// Dove si guarda, in sola lettura: .claude/agents/<nome>.md e .claude/skills/<nome>/ del progetto e della cartella di
// configurazione di Claude Code (ctx.home), e le stesse cartelle dentro i plugin installati (<home>/plugins/…, dove
// il nome è <plugin>:<nome>). Dei file si leggono solo dimensione e hash, mai il testo da restituire.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isName } = require('./common');

// i tipi di agente di serie di Claude Code (si possono sempre tenere)
const BUILTIN_AGENTS = ['general-purpose', 'Explore', 'Plan', 'claude-code-guide', 'statusline-setup', 'output-style-setup', 'fork'];
const MAX_FILES = 500, MAX_DEPTH = 6, MAX_BYTES = 2 * 1024 * 1024;

function listDir(d) { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } }
function fileHash(p) {
  try {
    const st = fs.statSync(p);
    if (!st.isFile() || st.size > MAX_BYTES) return { size: st.size, sha: null };
    return { size: st.size, sha: crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') };
  } catch { return null; }
}

// gli agenti e le skill di una cartella .claude (o della radice di un plugin); prefix: '<plugin>:' per i plugin
function scanRoot(root, where, prefix, out) {
  for (const e of listDir(path.join(root, 'agents'))) {
    if (!e.isFile() || !/\.md$/i.test(e.name)) continue;
    const name = prefix + e.name.slice(0, -3);
    if (!isName(name) || out.agents.size >= MAX_FILES) continue;
    const h = fileHash(path.join(root, 'agents', e.name));
    if (h) out.agents.set(name, { where, ...h });
  }
  for (const e of listDir(path.join(root, 'skills'))) {
    if (!e.isDirectory()) continue;
    const name = prefix + e.name;
    if (!isName(name) || out.skills.size >= MAX_FILES) continue;
    const h = fileHash(path.join(root, 'skills', e.name, 'SKILL.md'));
    if (h) out.skills.set(name, { where, ...h });
  }
}

// i plugin installati: ogni cartella sotto <home>/plugins che ha agents/ o skills/ è un plugin, col nome della cartella
function scanPlugins(dir, depth, out) {
  if (depth > MAX_DEPTH) return;
  for (const e of listDir(dir)) {
    if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    const kids = new Set(listDir(p).filter(k => k.isDirectory()).map(k => k.name));
    if (kids.has('agents') || kids.has('skills')) {
      if (isName(e.name)) { scanRoot(p, 'plugin', e.name + ':', out); out.plugins.add(e.name); }
    } else scanPlugins(p, depth + 1, out);
  }
}

// { agents: Map nome → { where, size, sha }, skills: Map, plugins: Set, knownAgents: Set, knownSkills: Set }
// where: 'project' | 'user' | 'plugin'. Le mappe tengono lo sha256 del file per l'hash dell'harness; nell'impronta va
// solo con l'HMAC del segreto (common.hmac), mai così
function defined(ctx) {
  const out = { agents: new Map(), skills: new Map(), plugins: new Set() };
  if (ctx.cwd) scanRoot(path.join(ctx.cwd, '.claude'), 'project', '', out);
  if (ctx.home) {
    scanRoot(ctx.home, 'user', '', out);
    scanPlugins(path.join(ctx.home, 'plugins'), 0, out);
  }
  out.knownAgents = new Set([...BUILTIN_AGENTS, ...out.agents.keys()]);
  out.knownSkills = new Set(out.skills.keys());
  return out;
}

module.exports = { defined, BUILTIN_AGENTS };
