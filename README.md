<p align="center">
  <img
    src="https://raw.githubusercontent.com/tejasbenibagde/fuderu/main/public/fuderu.webp"
    alt="Fuderu Logo"
    width="420"
  />
</p>

<p align="center">
  Stable 1.6.1 canvas drawing engine for the web.
</p>

<p align="center">
  interpolation | adaptive spacing | pressure | image brushes | modules
</p>

---

[![npm version](https://img.shields.io/npm/v/fuderu.svg)](https://www.npmjs.com/package/fuderu)
[![Downloads](https://img.shields.io/npm/dm/fuderu?style=flat)](https://www.npmjs.com/package/fuderu)
[![License](https://img.shields.io/npm/l/fuderu.svg)](https://github.com/tejasbenibagde/fuderu/blob/main/LICENSE)
[![Docs](https://img.shields.io/badge/docs-live-blue?style=flat)](https://fuderu.vercel.app/)

## Features

- **Reliability & Sizing Helpers (v1.6.1)** – Electron/Chromium clipping and history-drift fixes (synchronous stroke flush gates, `rAF` cancellation, consistent `willReadFrequently: true` contexts, clamped patch bounds, defensive render resets), plus `cssSizing`, `applyDisplaySize()`, and integer dimension normalization.
- **Artist Workflow Essentials (v1.6.0)** – Undoable layer merge & flatten commands (`mergeDown`, `mergeVisible`, `flatten`) with blend-mode compositing and action replay, weighted pointer input stabilization (`stabilizer`), and configurable history depth & stroke coalescing (`maxHistorySize`, `historyCoalescing`).
- **Artist Tools: Selection, Transformation & Clipboard (v1.5.0 / v1.5.1)** – Marquee and freehand lasso selections (`selectRectangle`, `selectEllipse`, `selectLasso`, `renderSelectionOutline`); floating interactive transformations with move, rotate, scale, and flip (`beginTransform`, `commitTransform`, `renderTransformBox`); cross-layer and cross-document clipboard pipeline (`copy`, `cut`, `paste`, `ClipboardStore`); typed mask caching for scanline fills.
- **Reactive State & Layer Snapshots (v1.5.1)** – Clean single-argument `Layer` constructor contract, public `canvas.getLayerSnapshots()` returning cached immutable `LayerSnapshot` DTOs, and persistent offscreen stroke canvas reuse.
- **Reliable Action Replay & Artwork Reset (v1.5.3)** – Synchronous brush point flushing (`Brush.flush()`), stroke commit ordering for dots and multi-point paths, base layer ID preservation across `resetArtwork()`, robust active-layer fallbacks for external action logs, and safe layer management playback.
- **Operation Log & Action Replay Engine (v1.4.0)** – Serializable stroke/action event stream (`action:record`, `stroke:record`), full log recording (`getActionLog`), and programmatic replay (`replay`, `replayAction`) with speed control and progress callbacks.
- **Document Persistence API** – Export and import complete canvas state as versioned JSON with layer metadata and serialized bitmaps (`exportDocument`, `importDocument`, `exportPNG`).
- **Advanced Layer Controls** – Full layer stack with visibility, opacity, 16 blend modes, **Alpha Lock** (clip strokes to opaque pixels), and **Layer Lock** (protect layers from modifications).
- **Native Commands & Raster Operations** – Fast scanline flood fill (`floodFill`), vector shape primitives (`drawRectangle`, `drawEllipse`, `drawLine`), text rendering (`drawText`), and color sampling (`getColorAt`).
- **Observable State & Event System** – Reactive canvas event subscriptions (`change`, `stroke:start`, `stroke:end`, `action:record`, `stroke:record`, `layer:change`, `history:change`) and state snapshotting (`getSnapshot`).
- **Public History Navigation API** – Direct history timeline jumping (`goTo`), step summaries, and sparse bounding-box patch registration (`pushPatch`).
- **Canvas API & Direct Layer Methods** – Direct layer stack helpers (`getLayers`, `getLayerById`, `reorderLayers`) and pointer gesture handling.
- **Standalone Brush Engine** – Smooth Bezier interpolation, adaptive spacing, real pressure sensitivity, custom image brushes, and extensible dynamic modules.
- **TypeScript-First** – Full type safety with a framework-agnostic design.

## Release Focus

For Fuderu 1.6.1, this patch release fixes Electron/Chromium canvas clipping and undo/redo drift with synchronous stroke-flush gates, `requestAnimationFrame` cleanup, clamped history patch bounds, `setEraser()` config syncing, consistent `willReadFrequently: true` contexts, and defensive render resets, alongside additive `cssSizing`, `applyDisplaySize()`, and integer dimension normalization helpers.

## Releases

### 1.6.1

- **Electron & Chromium Clipping / History Fixes**: Fixed idle `finalizeStroke()` rendering, added `flushSync()`/`hasPendingPoints()` with `cancelAnimationFrame` cleanup, gated `undo`/`redo`/`clear`/layer/export calls with synchronous pending-stroke flushes, clamped out-of-bounds patch snapshots, synced `brush.config.eraser` in `setEraser()`, reused `Brush`'s `mixedCanvas`, standardized `willReadFrequently: true` across internal 2D contexts, and reset transforms/alpha/composite modes defensively.
- **Safer Defaults & CSS Sizing Helpers**: Added `cssSizing` (`"none" | "exact" | "fit" | "responsive"`), `willReadFrequently`, and `canvas.applyDisplaySize(mode?)`, normalized dimensions to positive integers, and warned when CSS border/padding offsets pointer mapping.
- **Regression Tests & Docs**: Added `test/ElectronClippingRegression.spec.ts` (30 test files / 217 tests) and updated Canvas API & Wrapper docs with Electron/Chromium guidance.

### 1.6.0

- **Layer Merge & Flatten Commands**: Added `canvas.mergeDown(layerId?)`, `canvas.mergeVisible()`, and `canvas.flatten(backgroundColor?)` with opacity/blend-mode compositing, lock guards, single-step `LayerStackHistoryEntry` undo/redo, and `replayAction()` handlers for `"mergeLayerDown"`, `"mergeVisible"`, and `"flatten"`.
- **Stroke Input Stabilizer**: Added configurable `stabilizer` (`0..1`, default `0`) on `CanvasOptions` and `BrushConfig` to smooth jittery mouse and stylus input before Bezier interpolation.
- **Configurable History Depth & Stroke Coalescing**: Exposed `maxHistorySize` and `historyCoalescing` on `CanvasOptions` alongside `HistoryManager.setMaxStackSize()` and exact union-rect coalescing for consecutive brush strokes.
- **Drawing Pad Hardening & E2E Tests**: Added undo-safe transform cancellation, mobile/tablet drawer and tool-rail responsiveness, and Playwright E2E test specs in `apps/drawing-pad`.

### 1.5.4

- **Transform Selection Mask Fix**: `TransformSession.commit()` renders transformed selection masks onto an intermediate canvas and `Selection.setTransformedMask()` guards against self-copying so selection masks remain active after commit.
- **Document Import State Sync**: `canvas.importDocument()` cancels active transforms, clears and resizes selections to imported bounds, and syncs `brush.isAlphaLocked` with the restored active layer.
- **Action Replay Symmetry**: `replayAction()` falls back to the active layer for `"copy"`, `"cut"`, and `"transform"` (skipping locked layers), and `"paste"` with `createLayer: true` no longer duplicates the created layer on replay.
- **Package Exports & TypeScript DX**: Ordered `"types"` ahead of `"default"` in `package.json` `"exports"` and exported `ClipboardStore`, `HistoryManager`, `CanvasOptions`, and `LayerOptions` from `fuderu`.

### 1.5.3

- **Vanishing Stroke Fix & Replay Robustness**:
  - **Base Layer ID Preservation**: `LayerManager.resetToSingleLayer()` reuses and clears the existing base layer without regenerating a random UUID, preserving the document's `initialBaseLayerId` so recorded actions find their target layers upon replay.
  - **Stroke Execution & Flush Ordering**: Reordered `replayAction("stroke")` to invoke `commitStroke()` prior to `brush.render()` and `await brush.flush()`, guaranteeing single-dot clicks/taps and end-of-stroke callbacks execute within the flush cycle before compositing.
  - **Active Layer Fallbacks**: Added fallback to `this.layers.getActive()` across all raster replay handlers (`stroke`, `floodFill`, shapes, text, fills) so external action logs targeting missing or mismatched layer IDs replay cleanly.
  - **Layer Operation Replay Guards**: Protected `createLayer`, `deleteLayer`, `moveLayer`, and `duplicateLayer` against duplicate IDs or missing targets during playback.
- **Brush Flush API**: Added awaitable `Brush.flush(): Promise<void>` to synchronously drain and resolve all queued points before completing a stroke.
- **Single-Point Touch & Click Handling**: Updated `Brush.finalizeStroke()` to process single points directly via `processPoint()` when no subsequent drag events exist.
- **Artwork Reset API**: Added `canvas.resetArtwork()` to reset layers, selection, transform state, and history without clearing the action log.
- **Vanilla Replay Experience**: Updated the playground to use `resetArtwork()`, synchronize layer controls during playback, and display live replay progress.

### 1.5.1

- **Clean Layer Constructor & Signature Alignment**: Reverted `Layer` constructor to strictly accept a single argument (`new Layer(options: LayerOptions)`), removed internal mutation callback leaks, and scoped snapshot invalidation cleanly within `LayerManager`.
- **Public Layer Snapshots API**: Added `canvas.getLayerSnapshots(): readonly LayerSnapshot[]` directly on `Canvas` (and `getSnapshots()` on `LayerManager`) returning cached immutable `LayerSnapshot` DTOs for reactive state bindings (React `useSyncExternalStore`, Zustand, Svelte, Vue).
- **Fast Selection Mask Buffer in Flood Fill**: Added `Selection.getMaskData()` 1D typed mask caching, replacing synchronous `getImageData` context stalls in scanline fills with $\mathcal{O}(1)$ typed memory lookups.
- **Stroke Canvas Reuse**: Replaced per-stroke canvas allocation thrashing with a reusable persistent offscreen buffer (`getStrokeBeforeCanvas`), eliminating garbage collection pauses during rapid sketching.
- **Floating Transform Export Preservation**: Ensured in-progress floating transforms are seamlessly composited into output images and serialized documents in `canvas.exportPNG()` and `canvas.exportDocument()`.
- **Resource Teardown**: Updated `canvas.destroy()` to explicitly zero-out and detach all scratch canvases to prevent GPU memory retention.

### 1.5.0

- **Selection Tools**: Rectangular marquee, elliptical marquee, and freehand lasso selections (`selectRectangle`, `selectEllipse`, `selectLasso`, `selectAllSelection`, `clearSelection`, `invertSelection`) backed by an offscreen bitmask buffer supporting boolean combine modes (`replace`, `add`, `subtract`, `intersect`), dual-tone animated marching ants outline rendering (`renderSelectionOutline`), and automatic brush/command clipping.
- **Transform Operations**: Interactive floating transformation sessions (`beginTransform`, `commitTransform`, `cancelTransform`, `transform`, `translate`, `rotate`, `scale`, `flipHorizontal`, `flipVertical`) with live resize handles, rotator handle, and pivot rendering (`renderTransformBox`), selection-aware pixel lifting and mask updating, alpha lock preservation, and undoable history patch generation.
- **Clipboard Pipeline**: Unified clipboard store (`ClipboardStore`, `copy`, `cut`, `paste`) enabling raster selection and layer region transfers across layers and separate document instances, with optional new layer creation, marquee wrapping, floating transform initiation, and system clipboard interoperability.

### Earlier Releases Summary

- **v1.4.x**: Introduced the Operation Log & Action Replay Engine (`CanvasAction`, `action:record`, `stroke:record`, `replay`), immutable `CanvasSnapshot` with frozen `LayerSnapshot` DTOs, encapsulated `LayerManager` (`canvas.layers` private), nominal type aliases (`LayerId`, `ActionId`, `DocumentId`), schema version migration architecture (`migrateDocument`), and Alpha Lock flood fill correctness.
- **v1.3.x**: Introduced the Document Persistence API (`exportDocument`, `importDocument`, `exportPNG`), Advanced Layer Controls (`alphaLock`, `locked`), native raster commands (`floodFill`, `drawRectangle`, `drawEllipse`, `drawLine`, `drawText`, `getColorAt`), reactive state events (`change`, `stroke:start`, `stroke:end`), and public history navigation (`goTo`, `pushPatch`).
- **v1.2.x**: Major performance and memory optimizations: sparse bounding-box history patches (90-95% memory reduction), offscreen compositing cache ($O(1)$ brush strokes), and pointer gesture isolation.
- **v1.1.x & v1.0.x**: Decoupled global history engine across layers, undoable layer properties, and initial stable architecture.

> _For complete historical changelogs across all releases, see [CHANGELOG.md](./CHANGELOG.md)._

## Installation

```bash
npm install fuderu
```

## Quick Start

```ts
import { Canvas } from "fuderu";

const painter = new Canvas({
  canvas: "#canvas",
  document: {
    width: 1536,
    height: 1536,
  },
  pressureSimulation: true,
  brush: {
    color: "#000000",
    size: 20,
    spacing: 0.5,
  },
});

// Layer management
const layer = painter.createLayer("Sketch");
painter.setActiveLayer(layer.id);

painter.loadConfig({
  color: "#ff6b6b",
  size: 32,
  eraser: false,
});

painter.undo();
painter.redo();
painter.clear();
```

## Layer System

Fuderu includes a full layer stack with Photoshop-like capabilities.

### Layer Management

```tsx
// Create a layer
const sketch = painter.createLayer("Sketch");

// Get all layers
const layers = painter.getLayers();

// Get active layer
const active = painter.getActiveLayer();

// Set active layer
painter.setActiveLayer(sketch.id);

// Update layer properties
painter.updateLayer(sketch.id, {
  name: "Final Sketch",
  visible: true,
  opacity: 0.8,
  blendMode: "multiply",
});

// Duplicate a layer
const copy = painter.duplicateLayer(sketch.id);

// Move layer (stack order)
painter.moveLayer(sketch.id, 0); // Move to bottom

// Delete a layer
painter.deleteLayer(sketch.id);
```

## Blend Modes

Currently available blend modes:

| Mode        | Description                          |
| ----------- | ------------------------------------ |
| source-over | Normal                               |
| multiply    | Darkens with underlying colors       |
| screen      | Lightens with underlying colors      |
| overlay     | Combines multiply and screen         |
| darken      | Keeps darker colors                  |
| lighten     | Keeps lighter colors                 |
| color-dodge | Brightens underlying colors          |
| color-burn  | Darkens underlying colors            |
| hard-light  | Strong overlay effect                |
| soft-light  | Soft overlay effect                  |
| difference  | Subtracts colors                     |
| exclusion   | Similar to difference but softer     |
| hue         | Uses hue of top layer                |
| saturation  | Uses saturation of top layer         |
| color       | Uses hue and saturation of top layer |
| luminosity  | Uses luminosity of top layer         |

## Flow And Opacity

- **Opacity** – Stroke-level ceiling (0-1). Applied once per stroke.
- **Flow** – Per-stamp alpha buildup. Lower flow = slower paint buildup.
- **Spacing-Aware Flow** – Automatically compensates for dense stamp spacing.

## Image Brushes

```ts
await painter.loadImage("/brushes/star.png");

painter.loadConfig({
  rotation: {
    mode: "flow",
    smoothing: 0.15,
  },
});
```

Transparent images can be used as brush stamps with recoloring and rotation.

## Modules

```ts
import { Brush, DynamicShapeModule, SpreadModule } from "fuderu";

const brush = new Brush(canvas, {
  color: "#111111",
  size: 24,
});

brush.useModule(
  new DynamicShapeModule({
    sizeJitter: 0.4,
    sizeJitterTrigger: "pressure",
  }),
);

brush.useModule(
  new SpreadModule({
    spreadRange: 0.3,
    count: 3,
  }),
);
```

### Built-in modules:

- **DynamicShapeModule** – Size, angle, and roundness jitter
- **DynamicTransparencyModule** – Opacity and flow jitter
- **SpreadModule** – Position scatter
- **PatternModule** – Pattern-based stamping

## Status

Fuderu 1.6.1 is the current stable release, providing a complete canvas engine with Electron/Chromium clipping and history-drift fixes, CSS display sizing helpers (`cssSizing`, `applyDisplaySize()`), layer merge & flatten commands, stroke stabilization, configurable history depth and coalescing, reliable serializable action replay, selection & floating transform pipelines, cross-document clipboard transfer, artwork reset support, layer controls (including Alpha Lock and Layer Lock), native raster commands, multi-pointer gesture safety, state events, document persistence with lock state serialization, pressure sensitivity, and extensible brush modules.

The library is fully verified with robust unit testing via Vitest, browser-style canvas rendering tests, and various local playground environments across multiple web frameworks.

For full detailed guides and API documentations, check out the live documentation portal or look under the `/docs` folder.

## License

[MIT](https://github.com/tejasbenibagde/fuderu/blob/main/LICENSE)
