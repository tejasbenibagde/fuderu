# Changelog

All notable changes to the **fuderu** drawing library will be documented in this file.

---

## [1.6.1] - 2026-12-24

- **Electron & Chromium Clipping / History Drift Fixes**:
  - Updated `Brush.finalizeStroke()` to trigger `render()` when queued points remain and the render loop is idle, preventing stranded final taps and callbacks.
  - Added `Brush.hasPendingPoints()` and synchronous `Brush.flushSync()` (with `flush()` delegating to `flushSync()`) and tracked `rafId` so `flushSync()` and `resetStrokeState()` cancel orphaned `requestAnimationFrame` loops cleanly.
  - Added synchronous `flushPendingStroke()` gates in `Canvas` before `handlePointerDown()`, `undo()`, `redo()`, `clear()`, `setActiveLayer()`, `mergeDown()`, `mergeVisible()`, `flatten()`, `resize()`, `setDocumentSize()`, `importDocument()`, `exportDocument()`, `exportPNG()`, and `destroy()`, plus `resetPendingPointerState()` on state-resetting operations.
  - Fixed `Canvas.commitStroke()` to snapshot brush size and config synchronously at commit time and clamp/skip out-of-bounds patch rectangles via `getPatchBounds()`, preventing corrupted `getImageData` history patches.
  - Fixed `Canvas.setEraser(enabled)` to keep `brush.config.eraser` synchronized with active eraser state.
  - Standardized `willReadFrequently` (default `true`) across `Brush`, `Layer`, `LayerManager`, and `Canvas` 2D contexts, added a reusable `mixedCanvas`/`mixedContext` buffer inside `Brush.getMixedCanvas()` with null-guard safety, and added defensive transform/alpha/composite resets across `Brush`, `Layer`, `HistoryManager`, and `Canvas`.
- **Safer Defaults & CSS Sizing Helpers**:
  - Added `cssSizing` (`"none" | "exact" | "fit" | "responsive"`, default `"none"`) and `willReadFrequently` options to `CanvasOptions`, plus public `canvas.applyDisplaySize(mode?)` helper.
  - Normalized canvas, brush, layer, and history patch dimensions to positive integer pixels (warning on non-finite, non-positive, or fractional dimensions) and added a warning when CSS border/padding offsets pointer coordinates.
  - Exported `type CanvasCssSizing` and `type BrushContextOptions` from `src/index.ts`.
- **Regression Coverage & Docs**:
  - Added `test/ElectronClippingRegression.spec.ts` and expanded `test/Brush.spec.ts` and `test/Canvas.spec.ts` (**30 test files / 217 tests**, `91.42%` V8 statement coverage).
  - Updated `docs/docs/api/canvas.mdx` and `docs/docs/guides/canvas-wrapper.mdx` with `cssSizing`, `willReadFrequently`, `applyDisplaySize()`, and Electron/Chromium troubleshooting guidance.

## [1.6.0] - 2026-12-21

- **Layer Merge & Flatten Commands**:
  - Added `LayerManager.cloneLayer()`, `mergeDown(layerId?)`, `mergeVisible()`, and `flatten(backgroundColor?)` with full `opacity` and `blendMode` compositing, locked-layer guards, and hidden-layer handling.
  - Added `Canvas.mergeDown(layerId?)`, `Canvas.mergeVisible()`, and `Canvas.flatten(backgroundColor?)` committing any active transform session, syncing brush context and `isAlphaLocked`, pushing a single undoable `LayerStackHistoryEntry` (`replaceLayersOnly()`), and recording `"mergeLayerDown"`, `"mergeVisible"`, and `"flatten"` actions.
  - Added `MergeVisibleLayersAction` and `FlattenLayersAction` to `CanvasAction` and wired `"mergeLayerDown"`, `"mergeVisible"`, and `"flatten"` handlers in `Canvas.replayAction()`.
- **Stroke Input Stabilizer**:
  - Added `stabilizer` (`0..1`, default `0`) to `BrushBasicConfig`, `BrushConfig`, and `CanvasOptions` with exponential moving average pointer smoothing inside `Brush.putPoint()` prior to Bezier interpolation and automatic reset between strokes.
- **Configurable History Depth & Stroke Coalescing**:
  - Added `maxHistorySize` (default `30`, clamped `>= 1`) and `historyCoalescing` (`coalesceWindowMs`, `maxCoalescedStrokes`) to `CanvasOptions` and `HistoryManager`.
  - Added `HistoryManager.getMaxStackSize()`, `setMaxStackSize()`, `getCoalescingOptions()`, `setCoalescingOptions()`, and exact union-bounds pixel coalescing for consecutive `"stroke"` entries when enabled.
  - Exported `LayerStackHistoryEntry` and `type HistoryContext` from `src/index.ts`.
- **Drawing Pad Hardening & E2E Tests (`apps/drawing-pad`)**:
  - Added undo-safe transform cancellation (undoing or pressing `Escape` cancels an active transform without popping prior history), responsive mobile/tablet tool rail and inspector drawer, touch-friendly transform action bar wrapping, and responsive initial zoom.
  - Added Playwright E2E configuration (`apps/drawing-pad/playwright.config.ts`), test suite (`apps/drawing-pad/e2e/drawing-pad.spec.ts`), and `"test:e2e"` script while keeping `apps/drawing-pad` pinned to published `fuderu@^1.5.3`.
- **Unit & Integration Coverage**:
  - Added `test/LayerMerge.spec.ts` and expanded `test/Brush.spec.ts`, `test/HistoryManager.spec.ts`, and `test/Canvas.spec.ts`. Excluded `apps/**`, `docs/**`, and `playground/**` from `vitest.config.ts`.

## [1.5.4] - 2026-12-17

- **Transform Selection Mask Fix**:
  - Updated `TransformSession.commit()` to render `floatingMask` onto an intermediate canvas before passing it to `Selection.setTransformedMask()`, and guarded `Selection.setTransformedMask()` against self-copy wipes when the incoming canvas matches `maskCanvas`, preserving transformed selection masks after commit.
- **Document Import State Sync**:
  - Updated `Canvas.importDocument()` to cancel any active `TransformSession`, resize `Selection` to the imported document dimensions and clear stale selections, reset `brush.setSelectionMask(null)`, and synchronize `brush.isAlphaLocked` with the restored active layer without emitting duplicate `"layer:change"` events.
- **Action Replay Symmetry & Paste Deduplication**:
  - Added active-layer fallbacks (with locked-layer guards on mutating actions) for `"transform"`, `"copy"`, and `"cut"` in `Canvas.replayAction()`.
  - Updated `Canvas.paste()` to record `createLayer: false` on the logged `"paste"` action when `createLayer: true` was already handled by `createLayer()`, preventing duplicate layers on replay.
- **Package Exports & TypeScript DX**:
  - Reordered `"types"` before `"default"` in `package.json` `"exports"` conditions (`import` and `require`) to eliminate bundler TypeScript condition warnings.
  - Exported `ClipboardStore`, `HistoryManager`, `type CanvasOptions`, and `type LayerOptions` directly from `src/index.ts`.
- **Test Coverage Expansion**:
  - Expanded unit and integration tests across `Transform.spec.ts`, `Clipboard.spec.ts` (`toBlob`/`fromBlob` and system clipboard flows), `DocumentPersistence.spec.ts`, and `ActionReplay.spec.ts` (**28 test files / 199 tests**, `91.25%` V8 statement coverage).

## [1.5.3] - 2026-10-25

- **Reliable Action Replay & Vanishing Stroke Fix**:
  - **Base Layer ID Preservation**: Fixed base layer UUID mutation during `resetArtwork()` by having `LayerManager.resetToSingleLayer(preservedId)` reuse and clear the existing base layer, preserving `initialBaseLayerId` so recorded actions correctly resolve their target layers.
  - **Stroke Finalization Execution Order**: Reordered `replayAction("stroke")` to call `commitStroke()` before `brush.render()` and `await brush.flush()`, ensuring single-point clicks/dots and end-of-stroke callbacks execute within the synchronous flush cycle.
  - **Missing Layer Fallbacks**: Added fallback to `this.layers.getActive()` across all replay action handlers (`stroke`, `floodFill`, shapes, text, and fills) so recorded actions targeting mismatched or external layer IDs execute cleanly.
  - **Layer Operation Replay Guards**: Protected `createLayer`, `deleteLayer`, `moveLayer`, and `duplicateLayer` against duplicate IDs or missing targets during playback.
- **Brush Flush & Single-Point Rendering**:
  - Added awaitable `Brush.flush(): Promise<void>` to synchronously drain and resolve all queued points before completing a stroke.
  - Updated `Brush.finalizeStroke()` to process single-point clicks/taps directly via `processPoint()` when no subsequent drag events exist.
- **Artwork Reset API**:
  - Added `Canvas.resetArtwork()` to reset the layer stack to a single clean base layer, clear active selection and transform sessions, reset history, and preserve the recorded action log.
- **Vanilla Playground Enhancements**:
  - Updated `triggerReplay()` to refresh layer lists and preview thumbnails dynamically during playback without mutating the recorded action log.
- **Test Coverage**:
  - Added integration test verifying multi-point strokes, single-point dots, `resetArtwork()` layer preservation, and lossless replay.

## [1.5.2] - 2026-10-25

- **Reliable Stroke Replay**:
  - Added `Brush.flush()` to finish pending brush points synchronously and await completion before a replayed stroke is committed.
  - Updated `Canvas.replay()` to remap recorded layer IDs that are not present on the destination canvas to its active starting layer. Layer IDs created by `createLayer` actions remain unchanged so later actions continue to target the right layer.
  - Updated the vanilla playground replay flow to reset artwork before playback, keep layer UI state in sync during playback, and report progress using the replay callbacks.
- **Artwork Reset API**:
  - Added `Canvas.resetArtwork()` to replace the layer stack with a clean Background layer, clear selection and transform state, reset history, and preserve the recorded action log.
- **Replay Regression Coverage**:
  - Added tests for replaying strokes onto a canvas with a different initial layer ID, flushing brush work before commit, and resetting artwork without clearing the action log.

## [1.5.1] - 2026-10-04

- **Single-Argument Layer Constructor & Signature Alignment**:
  - Reverted `Layer` constructor to accept strictly 1 argument: `constructor(options: LayerOptions)`.
  - Removed internal `_onMutation` and `setOnMutation()` methods from `Layer`, preventing signature mismatch errors (`Expected 1 arguments, but got 2` and `Property 'setOnMutation' does not exist on type 'Layer'`).
  - Scoped snapshot cache invalidation directly inside `LayerManager` methods (`createLayer`, `deleteLayer`, `duplicateLayer`, `moveLayer`, `reorderLayers`, `updateLayer`, `resize`, `replaceAllLayers`).
- **Public Layer Snapshot Query API**:
  - Exposed `canvas.getLayerSnapshots(): readonly LayerSnapshot[]` directly on `Canvas` for reactive state consumers (React `useSyncExternalStore`, Zustand, Svelte stores, Vue `ref`).
  - Added `getSnapshots()` alias on `LayerManager`.
- **High-Performance Selection Mask Buffer in Flood Fill**:
  - Added `Selection.getMaskData(): Uint8ClampedArray` caching a 1D pixel mask buffer upon mask mutation.
  - Replaced synchronous `maskCtx.getImageData(px, py, 1, 1)` context stalls inside scanline flood fills with direct $\mathcal{O}(1)$ typed memory indexing.
- **Persistent Offscreen Stroke Canvas Reuse**:
  - Replaced per-stroke `document.createElement("canvas")` allocation thrashing in `handlePointerDown()` and `replay()` with a reusable persistent `getStrokeBeforeCanvas(w, h)` instance, eliminating garbage collection pauses during rapid sketching.
- **Floating Transform Serialization in Exports**:
  - Updated `canvas.exportPNG()` and `canvas.exportDocument()` to composite the active floating transform onto the target layer if an export is requested during an ongoing transform session.
- **Comprehensive Resource Teardown in `canvas.destroy()`**:
  - Zeroed dimensions (`width = 0, height = 0`) on all internal offscreen scratch canvases (`currentStrokeBeforeCanvas`, `scratchCanvas`, `cacheBelowCanvas`) to guarantee immediate GPU backing buffer deallocation upon unmount.
- **Selection Boundary Precision**:
  - Corrected boundary check in `Selection.containsPoint()` from `x > bounds.x + bounds.width` to strict `>=` rejection.
- **Alpha Fallback Robustness**:
  - Ensured `Canvas.getColorAt()` properly falls back to `"0"` rather than producing an empty string when alpha is 0.

---

## [1.5.0] - 2026-09-27

- **Selection Tools**:
  - `Selection` class managing an offscreen bitmask buffer supporting boolean combine modes (`replace`, `add`, `subtract`, `intersect`).
  - Marquee selections: `canvas.selectRectangle`, `canvas.selectEllipse`, `canvas.selectLasso`.
  - Whole-canvas operations: `canvas.selectAllSelection`, `canvas.clearSelection`, `canvas.invertSelection`.
  - Dual-tone animated marching ants outline rendering (`renderSelectionOutline`).
  - Selection clipping integration: brush and eraser strokes, shapes, text, bucket fill, layer fill, and layer clear operations are constrained to the active selection.
  - Event dispatching (`selection:change`) and inclusion in `CanvasSnapshot`.
  - Action logging and replay pipeline integration for selection actions (`SelectRectangleAction`, `SelectEllipseAction`, `SelectLassoAction`, `SelectAllAction`, `ClearSelectionAction`, `InvertSelectionAction`).
- **Transform Operations**:
  - `TransformSession` class managing floating layer and selection transformation with live translation, non-uniform scaling, rotation, and customizable origin/pivot.
  - Interactive transform lifecycle on `Canvas`: `canvas.beginTransform`, `canvas.commitTransform`, `canvas.cancelTransform`, `canvas.isTransforming`, `canvas.getTransformSession`.
  - One-shot transformation helper methods: `canvas.translate`, `canvas.rotate`, `canvas.scale`, `canvas.flipHorizontal`, `canvas.flipVertical`, and `canvas.transform`.
  - Floating bounding box rendering (`renderTransformBox`) featuring directional resize handles, rotator handle with stem, and center pivot crosshair.
  - Selection integration: lifts only selected raster pixels into the floating canvas buffer, erases the source area from the layer canvas, transforms the selection mask upon commit (`selection.setTransformedMask`), and clamps history patch bounds.
  - Layer properties preservation: supports alpha lock (`source-atop`) and layer blend mode compositing during interactive floating transforms.
  - History stack integration: committing transformations pushes undoable/redoable bounding patch entries (`HistoryManager.pushPatch`).
  - Action logging and replay pipeline integration for `TransformAction` via `canvas.replay()`.
  - Reactive event dispatching (`transform:start`, `transform:change`, `transform:end`) and inclusion of `transform` in `CanvasSnapshot`.
- **Clipboard Pipeline**:
  - `ClipboardStore` static manager providing in-memory clipboard data sharing across multiple layers and separate `Canvas` document instances.
  - Core clipboard methods on `Canvas`: `canvas.copy()`, `canvas.cut()`, `canvas.paste()`, `canvas.hasClipboard()`, `canvas.getClipboard()`, and `canvas.clearClipboard()`.
  - Selection-aware extraction: cuts and copies extract pixels strictly bounded and clipped to the active selection mask (or non-empty layer content when no selection is active).
  - Undo/redo integration: cutting and pasting generate bounding before/after patch entries on `HistoryManager`.
  - Flexible paste configuration (`PasteOptions`): custom destination coordinates, new layer creation (`createLayer: true`), automatic selection marquee matching pasted bounds (`asSelection: true`), and immediate floating transform activation (`asTransform: true`).
  - Action logging and replay pipeline integration for `CopyAction`, `CutAction`, and `PasteAction` via `canvas.replay()`.
  - Event dispatching (`clipboard:copy`, `clipboard:cut`, `clipboard:paste`) and inclusion of `clipboard` in `CanvasSnapshot`.
  - Web Clipboard API integration: async helpers `copyToSystemClipboard()` and `pasteFromSystemClipboard()` for PNG Blob interoperability.

---

## [1.4.2] - 2026-08-23

- **Immutable `CanvasSnapshot`**:
  - `canvas.getSnapshot()` returns a deeply frozen `CanvasSnapshot` containing frozen `LayerSnapshot` DTOs (`Object.freeze`), guaranteeing that external state listeners (e.g. `useSyncExternalStore`) cannot mutate internal layer state or context references.
- **Encapsulated `LayerManager`**:
  - Encapsulated `canvas.layers` as a private property. All layer operations (creation, selection, reordering, retrieval, deletion, updates) are strictly accessed through public `Canvas` facade methods (`createLayer`, `deleteLayer`, `duplicateLayer`, `moveLayer`, `updateLayer`, `getLayers`, `getActiveLayer`, `getLayerById`, `reorderLayers`).
- **Explicit Type Aliases for Identifiers**:
  - Introduced nominal type aliases `type LayerId = string`, `type ActionId = string`, and `type DocumentId = string` across types, events, actions, history, and document persistence pipelines.
- **Document Version Migration Architecture**:
  - Introduced `CURRENT_DOCUMENT_VERSION = 1` constant and the `migrateDocument(rawDoc)` pipeline function to enforce payload schema validation and forward-compatibility migration for serialized documents.
- **Real Canvas2D Integration Test Suite**:
  - Added `test/CanvasIntegration.spec.ts` providing realistic software Canvas2D buffer simulation to verify multi-layer compositing, raster modifications, and history interactions without full mocking stubs.
- **Performance Benchmarking Suite**:
  - Added `test/PerformanceBenchmark.spec.ts` providing automated profiling for high-frequency point capture (>10,000 points/sec), 30-layer compositing throughput, and sub-millisecond snapshot generation.

---

## [1.4.1] - 2026-08-16

- **Alpha Lock Flood Fill Fix**:
  - Corrected pixel-level alpha blending in `canvas.floodFill()`: when `alphaLock === true`, original pixel alpha channels are strictly preserved and zero-alpha transparent pixels are left untouched.
  - Early-exit guard checks target alpha and avoids redundant pixel writes when colors match under alpha lock constraints.
- **Purge Obsolete History Code from `Brush`**:
  - Deleted legacy `maxUndoRedoStackSize`, `initCanvasStack()`, and dummy `undo()`/`redo()` stubs from `Brush.ts`, consolidating history orchestration exclusively under `HistoryManager` and `Canvas`.
- **Layer-Switch History Regression Test Suite**:
  - Added test coverage in `HistoryManager.spec.ts` guaranteeing that global undo/redo operates losslessly across arbitrary active-layer changes and multi-layer stacks.
- **Locked Layer Enforcement Matrix**:
  - Added comprehensive test suite in `Canvas.spec.ts` verifying that locked layers reject brush drawing, flood fill, clear, raster vector commands (`drawRectangle`, `drawEllipse`, `drawLine`, `drawText`), and layer deletion.
- **Persistence Round-Trip Testing**:
  - Added automated round-trip verification in `DocumentPersistence.spec.ts` comparing document dimensions, layer stacks, layer properties, and active layer ID before export and after import.

---

## [1.4.0] - 2026-08-09

- **Operation Log & Action Stream API**:
  - Introduced serializable action type definitions (`CanvasAction`, `StrokeAction`, `FloodFillAction`, `DrawRectangleAction`, `DrawEllipseAction`, `DrawLineAction`, `DrawTextAction`, `ClearLayerAction`, `FillLayerAction`, `CreateLayerAction`, `DeleteLayerAction`, `MoveLayerAction`, `SetLayerPropertiesAction`, `DuplicateLayerAction`).
  - Added canvas event stream hooks `"action:record"` and `"stroke:record"` for real-time stroke/action logging, audit trails, and multiplayer state synchronization.
  - Implemented `canvas.recordAction()`, `canvas.getActionLog()`, `canvas.clearActionLog()`, `canvas.replayAction(action)` and `canvas.replay(actionLog, options)` with custom playback speeds, delay intervals, and progress/action event callbacks.
  - Added internal `isReplaying` state isolation guard to ensure replaying recorded actions never causes duplicate action recording or recursive event loops.
- **Unit & Integration Test Suite**: Added `test/ActionReplay.spec.ts` testing stroke/action recording, event stream listeners, action log management, and cross-canvas action replay.

---

## [1.3.2] - 2026-08-02

- **Document Persistence Layer Lock Serialization**: Updated `exportDocument()` and `importDocument()` to serialize `alphaLock` and `locked` boolean flags, ensuring layer protection settings persist across JSON document export/import cycles.
- **Color Parsing Performance Optimization**: Refactored `parseCssColor()` to reuse a shared 1x1 2D canvas context rather than instantiating a new HTMLCanvasElement DOM node on every color parsing operation.
- **Canvas Cleanup & Listener Teardown**: Updated `canvas.destroy()` to clear event listeners (`listeners.clear()`) and reset active pointer state (`isDrawing = false`, `activePointerId = null`).
- **Unit Test Coverage**: Added tests in `DocumentPersistence.spec.ts` for layer lock persistence and `CanvasEvents.spec.ts` for lifecycle listener teardown on destruction.

---

## [1.3.1] - 2026-07-31

- **Off-Document Vector Command Safety**: Added bounds clipping (`getPatchBounds`) to `drawRectangle`, `drawEllipse`, `drawLine`, and `drawText`. Prevents out-of-bounds or zero-area commands from triggering invalid `getImageData` calls or generating empty history patches.
- **Multi-Touch & Pointer ID Isolation**: Added active `pointerId` tracking during pointer gestures. Prevents secondary touches or concurrent pointer events from altering or prematurely terminating active drawing strokes.
- **Tighter Rotated Ellipse Bounds**: Replaced circular bounding-box approximations in `drawEllipse` with exact rotated ellipse extents ($\sqrt{(r_x \cos\theta)^2 + (r_y \sin\theta)^2}$ and $\sqrt{(r_x \sin\theta)^2 + (r_y \cos\theta)^2}$), significantly reducing patch memory footprint.
- **Expanded Unit Test Suite**: Added regression test coverage for multi-pointer stroke isolation in `Canvas.spec.ts` and off-document vector shape safety in `NativeCommands.spec.ts`.

---

## [1.3.0] - 2026-07-28

- **First-Class Document Persistence API**
  - **`canvas.exportDocument(options?: { bitmap?: 'png' | 'jpeg' | 'webp', quality?: number })`**: Export full document state into a versioned, typed JSON payload including canvas dimensions, layer metadata (id, name, order, opacity, blendMode, visibility, alphaLock, locked), active layer ID, and serialized layer bitmaps.
  - **`canvas.importDocument(document: FuderuDocument)`**: Atomically load saved documents, recreating layers, loading bitmap graphics asynchronously, preserving active layer state, and re-initializing brush and history stacks.
  - **`canvas.exportPNG(options?: { includeBackground?: boolean, quality?: number })`**: High-level helper for exporting a flattened composite PNG image of the artwork with optional solid background compositing.
- **LayerManager Batch Layer Replacement** – Added `LayerManager.replaceAllLayers(layers, activeLayerId)` for atomic layer state swaps during document loading.
- **Observable State Model & Change Event System**
  - **`canvas.on(event, listener)` / `canvas.off(event, listener)`**: Typed event subscription mechanism. `on()` returns an unsubscribe callback.
  - **`canvas.getSnapshot()`**: Synchronous snapshot of the current canvas state (`documentWidth`, `documentHeight`, `layers`, `activeLayerId`, `history`) for UI bindings like `useSyncExternalStore`.
  - **`change` Event**: Emits a `CanvasSnapshot` whenever canvas layers, selection, history, document dimensions, or artwork content change.
  - **`stroke:start` & `stroke:end` Events**: Emits stroke lifecycle details (`layerId`, `point`, `bounds`, array of recorded `points`).
  - **`history:change` Event**: Emits history stack metrics (`canUndo`, `canRedo`, `index`, `length`).
  - **`layer:change` Event**: Emits updated layer lists and active layer ID.
- **Public & Extended History API**
  - **`canvas.history.getEntries()`**: Returns readonly summaries (`HistoryEntrySummary[]`) of all undo/redo history steps in the current timeline.
  - **`canvas.history.goTo(index: number)`**: Enables jumping directly to any point in the history timeline by auto-calculating required undo/redo operations.
  - **`canvas.history.pushPatch(...)`**: Allows external raster operations (text tools, filters, vector shapes, bucket fill) to register undoable patches using Fuderu's sparse bounding-box optimization. Supports both options objects (`PushPatchOptions`) and positional arguments.
  - **Automatic Event Integration**: History state navigation and patch registration trigger `history:change` and `change` events.
- **Native Commands for Common Raster Operations**
  - **Flood Fill / Bucket**: `canvas.floodFill(x, y, color, tolerance)` – Scanline flood fill algorithm on active layer with customizable color matching tolerance, producing optimized sparse history patches.
  - **Vector Primitives**: `canvas.drawRectangle(...)`, `canvas.drawEllipse(...)`, `canvas.drawLine(...)` – Built-in vector drawing primitives supporting fill, stroke, stroke width, corner radius, and rotation.
  - **Text Rasterization**: `canvas.drawText(text, x, y, style)` – Direct text rendering onto active layer with custom font size, family, weight, style, color, alignment, baseline, and optional maximum width.
  - **Eyedropper / Color Sampler**: `canvas.getColorAt(x, y, scope: 'activeLayer' | 'composite')` – Pixel color sampling returning RGBA channels, normalized hex, and CSS color strings.
  - **Layer Utility Actions**: `canvas.clearActiveLayer()`, `canvas.fillActiveLayer(color)` – High-level layer clearing and bucket filling commands with automatic undo history tracking.
- **Advanced Layer Controls**
  - **Alpha Lock**: `layer.alphaLock = true` (and `options.alphaLock`) – Restricts brush strokes, vector primitive drawing (`drawRectangle`, `drawEllipse`, `drawLine`, `drawText`), `fillActiveLayer`, and `floodFill` strictly to existing non-transparent pixels on the layer using `source-atop` compositing.
  - **Layer Lock**: `layer.locked = true` (and `options.locked`) – Protects layers from accidental modification or deletion. Blocks pointer stroke initiation, active layer clearing, bucket fills, flood fills, vector drawing, and layer deletion attempts (`deleteLayer`).
  - **Direct Layer Methods on Canvas**: Added `canvas.getLayers()`, `canvas.getLayerById(id)`, and `canvas.reorderLayers(ids)` to provide clean, typed access for reading, finding, and reordering document layers without relying on direct `canvas.layers` access.
  - **History & State Event Integration**: Property updates for `alphaLock` and `locked` support full undo/redo state tracking via `LayerPropertyHistoryEntry` and automatically emit `layer:change` and `change` state updates.

---

## Pre-1.3.0 Release History (Summary)

### v1.2.x Series

- **Performance & Drawing Optimizations**: Replaced `structuredClone` overhead with lightweight config cloning, throttled DOM `getBoundingClientRect` queries during active gestures, and implemented hardware-accelerated canvas `drawImage` layer scaling.
- **Sparse Bounding-Box History**: Switched undo/redo tracking from full canvas snapshots to localized changed pixel bounds, reducing memory usage by 90–95%.
- **Offscreen Compositing Cache**: Pre-composites static layers below the active drawing layer to reduce compositing calls from $O(N)$ to $O(1)$ during strokes.
- **Robust Pointer Capture & Size Controls**: Fallback-safe pointer capture for uninterrupted input, and lossless document resizing via `setDocumentSize(w, h, clearArtwork)`.

### v1.1.x Series

- **Decoupled Global History Engine**: Independent `HistoryManager` preserving undo/redo timelines across active layer switches.
- **Undoable Layer Properties**: Complete state tracking for layer property changes (opacity, name, visibility, blending).

### v1.0.x Series

- **Stable Core Baseline**: Official stable release establishing the primary `Canvas`, `Brush`, `LayerManager`, and `HistoryManager` architecture.
- **Input Gesture Safety & Fallbacks**: Hardened pointer lifecycle handlers and browser fallbacks for UUID generation.

### Pre-1.0.0 Experimental Releases (0.8.x)

- **Core Layer Stack**: Initial layer manager, layer stack reordering, and 16 blend modes.
- **Brush Engine & Pressure**: Bezier path smoothing, adaptive spacing, stylus pressure sensitivity, and custom image brushes with flow/rotation.
- **Module Architecture**: Extensible brush plugins including `DynamicShapeModule`, `DynamicTransparencyModule`, `SpreadModule`, and `PatternModule`.
