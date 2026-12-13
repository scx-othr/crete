# Diagram Preview — the Model as Boxes and Arrows

The VS Code extension ships a **generic diagram preview** for Crete models, in the spirit of the
Markdown preview: a webview next to (or instead of) the editor that draws the open `.crete` file as
boxes and arrows, and **updates live while you type** — no save, no command needed. It works for
models *and* metamodels: the diagram is always a view of the artifact tree of the open file.

```
 .crete file ─┐
              ├─► CreteDiagramService (language server) ─► diagram JSON ─► webview (ELK + SVG)
 editor text ─┘        (resolved document, per request)                        (pan, zoom, click)
```

## Modes

Three commands, with buttons in the editor title bar (the active mode's button hides):

| Mode | Command | What you get |
|---|---|---|
| Text | `Crete: Text` | editor only (the default) |
| Text + Diagram | `Crete: Text + Diagram` | diagram in a beside panel, **following the active Crete editor** like the Markdown preview |
| Diagram | `Crete: Diagram` | diagram replaces the editor column |

`Crete: Reveal in Diagram` (editor context menu) opens or focuses the diagram and highlights the
cursor position.

## Reading the diagram

| Element | Meaning |
|---|---|
| **Box** | one artifact. Header: the flags on their own line (italics, only when present), then the **concept in bold** and the name in plain text |
| **Compartment rows** | attribute and reference declarations, verbatim (`att = 42`). Script and DOC values collapse to `{{...}}` / `"""..."""`; a multi-line string keeps its first line and ends with `...` |
| **Nesting** | child artifacts are drawn inside their parent, UML-package style |
| **Arrow** | one clause; the label (e.g. `:extends`) sits at the **target end** of the edge, in italics |
| **Double-headed arrow** | a bidirectional clause pair (the metamodel's `:oppositeOf`): one edge, heads at both ends, each label at the end of the direction it describes |
| **Dashed box** | a stub standing in for a clause target outside the diagrammed file (cross-file or unresolved) |
| **Click on a box** | navigates to the declaration — and opens the other file when the box is a cross-file stub |
| **Highlight** | the box whose declaration contains the editor cursor is outlined; it scrolls into view when off screen |

## Live updates

Every edit restarts a 250 ms debounce and re-pulls the diagram from the language server
(`crete/diagram`, a custom LSP request), then re-lays out and re-renders. Stale layout results are
discarded, and a view the user has panned or zoomed survives updates.

## Export

Two buttons in the panel's top-right corner save the diagram via the usual save dialog:

- **SVG** — a standalone file: content fitted to a `viewBox` (pan and zoom reset), theme background
  and editor font baked in.
- **PNG** — the same drawing rasterized at 2x.

## Scale

Above 500 artifacts the diagram collapses to root level and shows a banner; below the limit the
full tree is drawn. The kernel metamodel (~90 artifacts) renders comfortably; very large models
are meant to be viewed through packages, not whole-file at once.

## How it is built

| Piece | Location | Role |
|---|---|---|
| `CreteDiagramService` | `packages/language/src/crete-diagram.ts` | walks the *resolved* document and emits the wire model: nodes (flags/concept/name, rows, children), clause edges, stubs, collapse flag |
| LSP request | `packages/language/src/crete-module.ts` | `crete/diagram`, served from the workspace index |
| `CreteDiagramManager` | `packages/extension/src/extension/diagram.ts` | commands, beside-panel following, debounced pulls, navigation clicks, export save dialogs |
| Renderer | `packages/extension/src/webview/main.ts` | ELK hierarchical compound layout + a custom SVG renderer; pan/zoom/pinch; highlight sync; export serialization |

The renderer is plain DOM/SVG in a CSP-restricted webview; layout runs in the webview, not the
extension host, so typing never blocks the UI.

## Layout notes

Layout uses ELK's `layered` algorithm with `hierarchyHandling: INCLUDE_CHILDREN` and orthogonal
routing. Box metrics are tuned for density (measured against the example models: canvas area −12 %
to −33 % over the first version). One measured surprise worth remembering: in the bundled ELK
build, the spacing and edge-routing options (`elk.spacing.nodeNode`,
`elk.layered.spacing.nodeNodeBetweenLayers`, `elk.layered.edgeRouting`) have **no effect on nested
graphs** — only box sizes and label space move density. The webview also accepts an `?algo=` URL
parameter as a development hook for comparing engines and tunings; the VS Code webview always uses
the default.

## Limitations (v1)

- Edges are not interactive; only boxes navigate.
- No printing or PDF; export covers SVG and PNG.
- Cross-file targets appear as stubs; clicking a stub opens the file rather than inlining it.
- Every refresh re-lays out the whole model (debounced); there is no incremental layout yet.