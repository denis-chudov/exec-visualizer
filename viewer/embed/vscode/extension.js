// A sample VS Code extension: the execviz player in a webview.
// "ExecViz: Show scenario" opens the scenario JSON of the active editor in the player. While it plays, the player
// sends the code of every step (execviz.code): the file opens in the editor, the step's lines are revealed and lit,
// the call that leads to the next step is framed. "ExecViz: Go to the step of the code at the cursor" does the reverse.
// Not published anywhere; run it with F5 from this folder (Extension Development Host).
'use strict';
const vscode = require('vscode');
const path = require('path');
const fs = require('fs');

const SCHEME = 'execviz-src';
// the player's scripts, in order (index.html loads the same ones)
const SCRIPTS = ['vendor/three.bundle.min.js', 'src/dsl.js', 'src/engine.js', 'src/render2d.js', 'src/render3d.js', 'src/hb.js',
  'src/diffcore.js', 'src/diffview.js', 'src/svgexport.js', 'src/embed.js', 'scenarios.bundle.js', 'src/app.js', 'src/boot.js'];

let panel = null;            // the one player panel
let pending = new Map();     // request id -> resolve (execviz.getFile and other replies)
let nextId = 1;
const files = new Map();     // execviz-src URI -> text (the code before / after the change, from the scenario's source)
let lastCode = null;         // the last execviz.code message
let decoRange = null, decoCall = null, decorated = [];

function viewerRoot() {
  const set = vscode.workspace.getConfiguration('execviz').get('viewerPath');
  return set ? path.resolve(set) : path.resolve(__dirname, '..', '..');
}

function activate(context) {
  decoRange = vscode.window.createTextEditorDecorationType({ isWholeLine: true, backgroundColor: 'rgba(242, 197, 92, 0.16)', overviewRulerColor: 'rgba(242, 197, 92, 0.8)', overviewRulerLane: vscode.OverviewRulerLane.Center });
  decoCall = vscode.window.createTextEditorDecorationType({ backgroundColor: 'rgba(255, 214, 102, 0.35)', border: '1px solid #ffd666', borderRadius: '2px' });
  context.subscriptions.push(decoRange, decoCall);
  context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(SCHEME, { provideTextDocumentContent: (uri) => files.get(uri.toString()) || '' }));
  context.subscriptions.push(vscode.commands.registerCommand('execviz.showScenario', showScenario));
  context.subscriptions.push(vscode.commands.registerCommand('execviz.stepAtCursor', stepAtCursor));
}

function showScenario() {
  const ed = vscode.window.activeTextEditor;
  let scenario = null;
  if (ed) { try { scenario = JSON.parse(ed.document.getText()); } catch (e) { /* not a scenario: the player shows its list */ } }
  const root = viewerRoot();
  if (!fs.existsSync(path.join(root, 'src', 'app.js'))) { vscode.window.showErrorMessage(`execviz: no player in ${root} (set execviz.viewerPath)`); return; }
  if (!panel) {
    panel = vscode.window.createWebviewPanel('execviz', 'execviz', vscode.ViewColumn.Beside, {
      enableScripts: true, retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.file(root)]
    });
    panel.onDidDispose(() => { panel = null; clearDecorations(); });
    panel.webview.onDidReceiveMessage(onMessage);
    panel.webview.html = html(panel.webview, root);
  }
  panel.reveal(vscode.ViewColumn.Beside, true);
  if (scenario) {
    // sent once the player is ready (a fresh panel), or now (a panel that is already up)
    panel._scenario = scenario;
    if (panel._ready) send({ type: 'execviz.load', scenario });
  }
}

function html(webview, root) {
  const u = (p) => webview.asWebviewUri(vscode.Uri.file(path.join(root, p))).toString();
  const csp = webview.cspSource;
  const codeIn = vscode.workspace.getConfiguration('execviz').get('codeIn');
  const scripts = SCRIPTS.filter((s) => fs.existsSync(path.join(root, s))).map((s) => `<script src="${u(s)}"></script>`).join('\n');
  // no inline script, no inline style, no eval: scripts and styles only from the viewer folder (the player sets
  // positions through element.style, which a CSP allows)
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${csp}; style-src ${csp}; img-src ${csp} data: blob:; media-src ${csp} blob:; font-src ${csp}; connect-src ${csp};">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${u('src/style.css')}"><link rel="stylesheet" href="${u('src/page.css')}">
</head><body>
<div id="execviz-app" data-messages="1" data-keyboard="focus" data-hash="0" data-code-panel="${codeIn === 'editor' ? 'external' : 'internal'}" data-theme="dark"></div>
${scripts}
</body></html>`;
}

function send(msg) { if (panel) panel.webview.postMessage(msg); }
function request(msg) {
  const id = nextId++;
  return new Promise((resolve) => { pending.set(id, resolve); send(Object.assign({ id }, msg)); setTimeout(() => { if (pending.has(id)) { pending.delete(id); resolve(null); } }, 5000); });
}

function onMessage(m) {
  if (!m || typeof m.type !== 'string') return;
  if (m.type === 'execviz.ready') {
    panel._ready = true;
    if (panel._scenario) send({ type: 'execviz.load', scenario: panel._scenario });
  } else if (m.type === 'execviz.reply') {
    const f = pending.get(m.id); if (f) { pending.delete(m.id); f(m.error ? null : m.result); }
  } else if (m.type === 'execviz.code') {
    lastCode = m;
    if (vscode.workspace.getConfiguration('execviz').get('codeIn') !== 'player') showCode(m).catch((e) => console.error('execviz', e));
  } else if (m.type === 'execviz.load') {
    if (panel) panel.title = `execviz: ${m.scenario || ''}`;
  }
}

// a file of the change in the editor: the workspace file (after the change) when there is one, else a read-only copy
async function docFor(file, side) {
  if (side === 'after' && vscode.workspace.getConfiguration('execviz').get('openWorkspaceFiles')) {
    const found = await vscode.workspace.findFiles(file, null, 1);
    if (found.length) return vscode.workspace.openTextDocument(found[0]);
  }
  const uri = vscode.Uri.from({ scheme: SCHEME, path: '/' + side + '/' + file });
  if (!files.has(uri.toString())) {
    const got = await request({ type: 'execviz.getFile', file, side });
    if (!got || typeof got.text !== 'string') return null;
    files.set(uri.toString(), got.text);
  }
  return vscode.workspace.openTextDocument(uri);
}

let showing = 0;
async function showCode(m) {
  const my = ++showing;
  const focus = m.focus;
  if (!focus) return;
  const doc = await docFor(focus.file, focus.side);
  if (!doc || my !== showing) return;
  const ed = await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preserveFocus: true, preview: true });
  if (my !== showing) return;
  clearDecorations();
  const line = (n) => Math.max(0, Math.min(doc.lineCount - 1, n - 1));
  // the step's lines in this file, on this side
  const ranges = (m.refs || []).filter((r) => r.file === focus.file && r.side === focus.side)
    .map((r) => new vscode.Range(line(r.lines[0]), 0, line(r.lines[1]), Number.MAX_SAFE_INTEGER));
  // the substrings: the call that leads to the next step
  const calls = (m.highlights || []).filter((h) => h.file === focus.file && h.side === focus.side && h.start != null)
    .map((h) => new vscode.Range(line(h.line), h.start, line(h.line), h.end));
  ed.setDecorations(decoRange, ranges);
  ed.setDecorations(decoCall, calls);
  decorated.push(ed);
  const at = calls[0] || ranges[0] || new vscode.Range(line(focus.line), 0, line(focus.line), 0);
  ed.revealRange(at, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  ed.selection = new vscode.Selection(at.start, calls[0] ? at.end : at.start);
}

function clearDecorations() {
  for (const ed of decorated) { try { ed.setDecorations(decoRange, []); ed.setDecorations(decoCall, []); } catch (e) { /* closed */ } }
  decorated = [];
}

// the reverse: the step whose code covers the cursor
async function stepAtCursor() {
  const ed = vscode.window.activeTextEditor;
  if (!ed || !panel) { vscode.window.showInformationMessage('execviz: open a scenario first (ExecViz: Show scenario)'); return; }
  const uri = ed.document.uri;
  let file, side;
  if (uri.scheme === SCHEME) { const p = uri.path.split('/'); side = p[1]; file = p.slice(2).join('/'); }
  else { file = vscode.workspace.asRelativePath(uri, false); side = 'after'; }
  const k = await request({ type: 'execviz.gotoCode', file, line: ed.selection.active.line + 1, side });
  if (!k) vscode.window.showInformationMessage(`execviz: no step runs ${path.basename(file)}:${ed.selection.active.line + 1}`);
}

function deactivate() { clearDecorations(); }

module.exports = { activate, deactivate };
