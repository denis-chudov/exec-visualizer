#!/usr/bin/env node
/*
 * The code of a diff scenario: its "source" resolved into the files it shows, each with the text before and after
 * the change and the diff between them. The viewer runs from disk and cannot run git, so this is done here, once:
 * tools/bundle.js writes it next to the scenario as scenarios/<ID>.src.js, and tools/check.js / validate.js use it
 * to check every code reference (file, side, line range).
 *
 * "source" modes (paths are relative to the viewer folder unless absolute):
 *   {"mode": "files",    "root": "examples/x/base", "patch": "examples/x/change.diff"}   files as they are + a patch
 *   {"mode": "worktree", "repo": "../my-repo"}                                    uncommitted changes: HEAD -> work tree
 *   {"mode": "commits",  "repo": "../my-repo", "base": "main", "head": "feature"}       base..head (a branch, commits)
 *   {"mode": "pr",       "repo": "../my-repo", "pr": 123, "remote": "origin", "into": "main"}
 *        a pull request of a local clone (git fetch <remote> pull/<n>/head; base = merge-base with <remote>/<into>)
 *   {"mode": "pr",       "github": "owner/repo", "pr": 123, "dir": "examples/x"}
 *        no clone: downloads the PR's .diff and the changed files at its merge base into "dir" once (needs network),
 *        then works as "files" from there
 * Optional in every mode: "files": ["Name.java", ...] (show these files; default: the files the steps point at),
 * "title", "pr", "base", "head" (labels).
 *
 * CLI:  node tools/diffsrc.js scenarios/X.json            what the source resolves to: files and changed blocks
 *       node tools/diffsrc.js scenarios/X.json --blocks   every changed block with its line ranges (to write "code" refs)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const dc = require('../src/diffcore.js');

const ROOT = path.join(__dirname, '..');
const abs = (p) => (path.isAbsolute(p) ? p : path.join(ROOT, p));
const git = (repo, args, opt = {}) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', opt.quiet ? 'ignore' : 'pipe'] });
const gitShow = (repo, rev, p) => { try { return git(repo, ['show', `${rev}:${p}`], { quiet: true }); } catch (e) { return ''; } };
const isTest = (p) => /(^|\/)(test|tests|integrationTest|testFixtures|__tests__)\//.test(p) || /Test\.\w+$|_test\.\w+$|\.test\.\w+$/.test(p);

/** The paths of the code references of a diff scenario (as written: full paths or file-name suffixes). */
function refsOf(sc) {
  const out = [];
  const one = (c) => { if (typeof c === 'string') { const m = /^([^@:]+)/.exec(c); if (m) out.push(m[1]); } else if (c && c.file) out.push(c.file); };
  for (const row of sc.steps || []) for (const v of [row].concat(row && typeof row === 'object' && !Array.isArray(row.ops) ? Object.values(row) : [])) { if (v && Array.isArray(v.code)) v.code.forEach(one); if (v && v.transition && typeof v.transition.file === 'string') out.push(v.transition.file); }
  return out;
}

/** Match a written path (full, or a suffix such as "Foo.java" or "impl/Foo.java") against the changed files. */
function matchFile(paths, name) {
  const n = String(name).replace(/\\/g, '/');
  const hits = paths.filter((p) => p === n || p.endsWith('/' + n));
  return hits;
}

function fromPatch(patchText, beforeOf) {
  return dc.parsePatch(patchText).map((f) => {
    const before = f.status === 'added' ? '' : beforeOf(f.old || f.path);
    let after;
    if (f.status === 'deleted') after = '';
    else after = dc.applyPatch(before, f);
    return { path: f.path, old: f.old, status: f.status, before, after, patch: f.text };
  });
}

function ghFetch(url, raw) {
  // synchronous for simplicity: node's fetch in a child process (this runs once per download)
  const code = `fetch(${JSON.stringify(url)},{headers:{'User-Agent':'execviz','Accept':${JSON.stringify(raw ? 'application/vnd.github.v3.diff' : 'application/vnd.github+json')}}}).then(async r=>{if(!r.ok)throw new Error(r.status+' '+r.statusText+' '+${JSON.stringify(url)});process.stdout.write(await r.text())}).catch(e=>{console.error(e.message);process.exit(1)})`;
  return execFileSync(process.execPath, ['-e', code], { encoding: 'utf8', maxBuffer: 256 << 20 });
}

/** pr mode without a clone: put the PR's base files and its diff into dir (once). */
function downloadPR(src) {
  const dir = abs(src.dir || `examples/${src.github.replace('/', '-')}-pr${src.pr}`);
  const patch = path.join(dir, `pr-${src.pr}.diff`);
  if (fs.existsSync(patch)) return { root: path.join(dir, 'base'), patch };
  const api = `https://api.github.com/repos/${src.github}`;
  const pr = JSON.parse(ghFetch(`${api}/pulls/${src.pr}`));
  const cmp = JSON.parse(ghFetch(`${api}/compare/${pr.base.sha}...${pr.head.sha}`));
  const base = cmp.merge_base_commit.sha;
  const text = ghFetch(`${api}/compare/${base}...${pr.head.sha}`, true);
  for (const f of dc.parsePatch(text)) {
    if (f.status === 'added') continue;
    const p = f.old || f.path;
    const body = ghFetch(`https://raw.githubusercontent.com/${src.github}/${base}/${p}`);
    fs.mkdirSync(path.dirname(path.join(dir, 'base', p)), { recursive: true });
    fs.writeFileSync(path.join(dir, 'base', p), body);
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(patch, text);
  fs.writeFileSync(path.join(dir, 'pr.json'), JSON.stringify({ github: src.github, pr: src.pr, base, head: pr.head.sha, title: pr.title }, null, 1));
  return { root: path.join(dir, 'base'), patch };
}

/** All changed files of a source, with their text on both sides. */
function changedFiles(src) {
  const mode = src.mode || 'files';
  if (mode === 'files') {
    if (!src.root || !src.patch) throw new Error('source "files" needs "root" (the files before the change) and "patch"');
    const root = abs(src.root);
    return fromPatch(fs.readFileSync(abs(src.patch), 'utf8'), (p) => {
      const f = path.join(root, p);
      if (!fs.existsSync(f)) throw new Error(`source: ${p} is in the patch but not in ${src.root}`);
      return fs.readFileSync(f, 'utf8');
    });
  }
  if (mode === 'worktree') {
    const repo = abs(src.repo || '.');
    const text = git(repo, ['diff', '--no-color', '--no-ext-diff', 'HEAD']);
    return dc.parsePatch(text).map((f) => ({
      path: f.path, old: f.old, status: f.status, patch: f.text,
      before: f.status === 'added' ? '' : gitShow(repo, 'HEAD', f.old || f.path),
      after: f.status === 'deleted' ? '' : fs.readFileSync(path.join(repo, f.path), 'utf8').replace(/\r\n/g, '\n')
    }));
  }
  if (mode === 'commits' || (mode === 'pr' && src.repo)) {
    const repo = abs(src.repo || '.');
    let base = src.base, head = src.head;
    if (mode === 'pr') {
      git(repo, ['fetch', src.remote || 'origin', `pull/${src.pr}/head`]);
      head = git(repo, ['rev-parse', 'FETCH_HEAD']).trim();
      base = git(repo, ['merge-base', `${src.remote || 'origin'}/${src.into || 'main'}`, head]).trim();
    }
    if (!base || !head) throw new Error('source "commits" needs "base" and "head"');
    const text = git(repo, ['diff', '--no-color', '--no-ext-diff', base, head]);
    return dc.parsePatch(text).map((f) => ({
      path: f.path, old: f.old, status: f.status, patch: f.text,
      before: f.status === 'added' ? '' : gitShow(repo, base, f.old || f.path),
      after: f.status === 'deleted' ? '' : gitShow(repo, head, f.path)
    }));
  }
  if (mode === 'pr' && src.github) return changedFiles({ ...downloadPR(src), mode: 'files' });
  throw new Error(`source: unknown mode "${mode}" (files, worktree, commits, pr)`);
}

/** The text of a file the change does not touch (context), or null. */
function contextText(src, p) {
  const mode = src.mode || 'files';
  const read = (f) => (fs.existsSync(f) && fs.statSync(f).isFile() ? fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n') : null);
  if (mode === 'files') return src.root ? read(path.join(abs(src.root), p)) : null;
  if (mode === 'worktree') return read(path.join(abs(src.repo || '.'), p));
  if (mode === 'commits' && src.head) { const t = gitShow(abs(src.repo || '.'), src.head, p); return t === '' ? null : t; }
  return null;
}

/**
 * Resolve a diff scenario's source: {mode, title, pr, base, head, files: [{path, status, before, after, patch}], all}
 * where files are the ones the scenario shows (its "files", else the ones its steps point at, else every non-test file).
 */
function resolve(sc) {
  const src = sc.source;
  if (!src || typeof src !== 'object') throw new Error('a diff needs "source"');
  const all = changedFiles(src);
  const paths = all.map((f) => f.path);
  const want = new Set();
  const pick = (name) => { const hits = matchFile(paths, name); if (hits.length === 1) want.add(hits[0]); };
  // "files" may also name files the change does not touch (full path from the root): shown as context, unchanged
  const extra = [];
  for (const name of Array.isArray(src.files) ? src.files : []) {
    if (matchFile(paths, name).length) { pick(name); continue; }
    const text = contextText(src, String(name).replace(/\\/g, '/'));
    if (text == null) throw new Error(`source: "${name}" is neither a changed file nor a file of the source (give its full path)`);
    extra.push({ path: String(name).replace(/\\/g, '/'), status: 'unchanged', before: text, after: text, patch: '' });
  }
  refsOf(sc).forEach(pick);
  let files = want.size || extra.length ? all.filter((f) => want.has(f.path)) : all.filter((f) => !isTest(f.path));
  files = files.concat(extra);
  return { mode: src.mode || 'files', title: src.title || '', pr: src.pr != null ? String(src.pr) : '', base: src.base || '', head: src.head || '', files, all: paths };
}

/** The sidecar the viewer loads: scenarios/<ID>.src.js. */
function sidecar(id, res) {
  const data = { id, mode: res.mode, title: res.title, pr: res.pr, base: res.base, head: res.head, all: res.all,
    files: res.files.map((f) => ({ path: f.path, status: f.status, before: f.before, after: f.after, patch: f.patch })) };
  return '// Generated by tools/bundle.js (tools/diffsrc.js). Do not edit.\n' +
    `(window.EXECVIZ_SRC = window.EXECVIZ_SRC || {})[${JSON.stringify(id)}] = ${JSON.stringify(data)};\n`;
}

/** Changed blocks of a resolved file, with the method they are in (for writing code references). */
function blocksOf(f) {
  const R = dc.rowsOf(f.before, f.after, dc.parsePatch(f.patch)[0] || { hunks: [] });
  const decl = /^\s*(?:@\w+\s+)*(?:(?:public|private|protected|static|final|abstract|synchronized|default)\s+)*(?:<[^>]+>\s+)?[\w$.<>[\],?\s]+?\s+([A-Za-z_$][\w$]*)\s*\(/;
  const scopeAt = (lines, n) => { for (let i = n - 1; i >= 0; i--) { const m = decl.exec(lines[i] || ''); if (m && !/^\s*(return|new|throw|if|for|while|switch|catch)\b/.test(lines[i])) return m[1]; } return ''; };
  return R.blocks.map((b) => {
    const rows = R.rows.slice(b.start, b.end);
    const ls = rows.map((r) => r.l).filter(Boolean), rs = rows.map((r) => r.r).filter(Boolean);
    return { k: b.k, before: ls.length ? [ls[0], ls[ls.length - 1]] : null, after: rs.length ? [rs[0], rs[rs.length - 1]] : null,
      scope: scopeAt(R.right, rs[0] || 1) || scopeAt(R.left, ls[0] || 1) };
  });
}

function main(argv) {
  const file = argv[2];
  if (!file) { console.error('usage: node tools/diffsrc.js scenarios/X.json [--blocks]'); process.exit(2); }
  const sc = JSON.parse(fs.readFileSync(file, 'utf8'));
  const res = resolve(sc);
  console.log(`${res.mode}: ${res.all.length} changed files, ${res.files.length} shown`);
  for (const f of res.files) {
    const bl = blocksOf(f);
    console.log(`  ${f.status.padEnd(8)} ${f.path}  (${bl.length} blocks; ${dc.splitLines(f.before).length} -> ${dc.splitLines(f.after).length} lines)`);
    if (argv.includes('--blocks')) for (const b of bl) console.log(`      ${b.k.padEnd(3)} before ${b.before ? b.before.join('-') : '—'}  after ${b.after ? b.after.join('-') : '—'}  ${b.scope}`);
  }
  if (!argv.includes('--blocks')) console.log('  not shown: ' + res.all.filter((p) => !res.files.some((f) => f.path === p)).map((p) => path.basename(p)).join(', '));
}

if (require.main === module) main(process.argv);
module.exports = { resolve, changedFiles, sidecar, refsOf, matchFile, blocksOf, isTest };
