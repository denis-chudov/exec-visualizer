# execviz in VS Code (sample)

A minimal extension that shows the execviz player in a webview. Not published; it is a sample to copy from.

Run it: open this folder in VS Code, press F5 (an Extension Development Host starts). There, open a scenario JSON
(for example `viewer/scenarios/IGN-7527.json`) and run **ExecViz: Show scenario**.

- The player opens beside the editor and loads the JSON of the active editor (`execviz.load`).
- On every step (and on each phase of a step's transition) the player sends `execviz.code`. The extension opens
  the file of the step and reveals its lines. Then it lights the step's lines and frames the call that leads to the
  next step (`highlights`: line, start, end):
  - For the code after the change, it opens the workspace file if the workspace has one (`execviz.openWorkspaceFiles`).
  - Otherwise it opens a read-only copy that it asks the player for (`execviz.getFile` → `execviz.reply`).
- **ExecViz: Go to the step of the code at the cursor** sends `execviz.gotoCode`: the player jumps to the step whose
  code covers that line.
- `execviz.codeIn`: `both` (default), `editor` (the player's own code panel is hidden), or `player`.
- `execviz.viewerPath`: the viewer folder. By default it is the folder two levels up (this sample lives in
  `viewer/embed/vscode`).

The webview has a strict CSP:
- no inline scripts and no `eval`; scripts and styles come only from the viewer folder (`localResourceRoots`);
- no inline styles either: the player sets positions through the CSSOM (`element.style`), which the CSP allows.

For a change, the code of the scenario comes from `viewer/scenarios/<ID>.src.js` (made by `node tools/bundle.js`).
