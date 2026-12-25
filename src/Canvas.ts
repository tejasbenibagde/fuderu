// src/Canvas.ts

import { Brush } from "./Brush";
import type { BrushConfig } from "./types/config";
import { MousePressure } from "./utils";
import {
  LayerManager,
  type CreateLayerOptions,
  type UpdateLayerOptions,
} from "./LayerManager";
import { Layer } from "./Layer";
import {
  migrateDocument,
  type FuderuDocument,
  type SerializedLayer,
  type ExportDocumentOptions,
  type ExportPNGOptions,
} from "./types/document";
import type {
  CanvasEventMap,
  CanvasSnapshot,
  StrokeBounds,
  StrokePoint,
} from "./types/events";
import type { LayerId, LayerSnapshot } from "./types/layers";
import type {
  CanvasAction,
  StrokeAction,
  ReplayOptions,
} from "./types/actions";
import type {
  DrawRectangleOptions,
  DrawEllipseOptions,
  DrawLineOptions,
  TextStyleOptions,
  ColorSample,
} from "./types/commands";
import {
  HistoryManager,
  CanvasStateHistoryEntry,
  LayerCreatedHistoryEntry,
  LayerDeletedHistoryEntry,
  LayerPropertyHistoryEntry,
  MoveLayerHistoryEntry,
  LayerStackHistoryEntry,
  type HistoryContext,
} from "./HistoryManager";
import type { HistoryManagerOptions } from "./types/history";
import { Selection } from "./Selection";
import type {
  SelectionMode,
  SelectionPoint,
  SelectionBounds,
  SelectionOutlineOptions,
} from "./types/selection";
import { TransformSession } from "./Transform";
import type { TransformOptions, TransformBoxOptions } from "./types/transform";
import { ClipboardStore } from "./Clipboard";
import type {
  ClipboardData,
  CopyOptions,
  CutOptions,
  PasteOptions,
  PasteResult,
} from "./types/clipboard";

let sharedColorCanvas: HTMLCanvasElement | null = null;
let sharedColorCtx: CanvasRenderingContext2D | null = null;

function parseCssColor(colorStr: string): [number, number, number, number] {
  if (typeof document === "undefined") {
    return [0, 0, 0, 255];
  }
  if (!sharedColorCanvas) {
    sharedColorCanvas = document.createElement("canvas");
    sharedColorCanvas.width = 1;
    sharedColorCanvas.height = 1;
    sharedColorCtx = sharedColorCanvas.getContext("2d");
  }
  if (!sharedColorCtx) return [0, 0, 0, 255];
  sharedColorCtx.clearRect(0, 0, 1, 1);
  sharedColorCtx.fillStyle = colorStr;
  sharedColorCtx.fillRect(0, 0, 1, 1);
  const data = sharedColorCtx.getImageData(0, 0, 1, 1).data;
  return [data[0], data[1], data[2], data[3]];
}

export type CanvasCssSizing = "none" | "exact" | "fit" | "responsive";

export interface CanvasOptions {
  canvas: HTMLCanvasElement | string;
  /**
   * The logical drawing resolution.
   * This is the size of the internal pixel buffer, independent of how
   * the canvas element is sized on screen via CSS.
   * Defaults to the displayed canvas size multiplied by devicePixelRatio.
   */
  document?: {
    width: number;
    height: number;
  };
  brush?: BrushConfig;
  pressureSimulation?: boolean;
  /**
   * Maximum number of undo steps retained in history.
   * @default 30
   */
  maxHistorySize?: number;
  /**
   * Optional stroke coalescing configuration for HistoryManager.
   */
  historyCoalescing?: HistoryManagerOptions;
  /**
   * Optional pointer input stabilization strength (0 = off, 1 = max smoothing).
   * Overrides `brush.stabilizer` when provided.
   */
  stabilizer?: number;
  /**
   * Controls whether fuderu manages the canvas element's CSS display sizing.
   * - `"none"` (default): leaves CSS width/height under caller control.
   * - `"exact"`: sets CSS width/height to exact document pixel dimensions.
   * - `"fit"`: scales cleanly within its parent while preserving aspect ratio.
   * - `"responsive"`: fills container width (`100%`) with document aspect ratio.
   */
  cssSizing?: CanvasCssSizing;
  /**
   * Passed consistently to the display canvas, layer canvases, and brush
   * offscreen buffers to avoid mixed GPU/CPU backing-store glitches in
   * Chromium and Electron during repeated `getImageData`/`putImageData` calls.
   * @default true
   */
  willReadFrequently?: boolean;
}

export class Canvas implements HistoryContext {
  private canvas: HTMLCanvasElement;
  public brush: Brush;
  private layers!: LayerManager;
  public history: HistoryManager;
  public selection!: Selection;
  private scratchCanvas: HTMLCanvasElement | null = null;
  private transformSession: TransformSession | null = null;

  private isDrawing = false;
  private activePointerId: number | null = null;
  private pendingStrokeCommit = false;
  private currentStrokeBeforeCanvas: HTMLCanvasElement | null = null;
  private currentStrokeLayerId: LayerId | null = null;
  private strokeMinX = Infinity;
  private strokeMinY = Infinity;
  private strokeMaxX = -Infinity;
  private strokeMaxY = -Infinity;

  private cacheBelowCanvas: HTMLCanvasElement | null = null;
  private cacheBelowValid = false;

  private listeners: Map<keyof CanvasEventMap, Set<unknown>> = new Map();
  private currentStrokePoints: StrokePoint[] = [];

  /** The logical drawing resolution width (internal pixel buffer) */
  public documentWidth: number;
  /** The logical drawing resolution height (internal pixel buffer) */
  public documentHeight: number;
  /** whether the caller provided an explicit document size */
  private documentProvided: boolean;
  private cssSizing: CanvasCssSizing;
  private readonly willReadFrequently: boolean;
  private warnedBoxModelOffset = false;

  /**
   * The underlying pressure simulator.
   * Replace at runtime to change K / minRange / maxRange.
   */
  public mousePressure: MousePressure;

  /**
   * When true, mouse/touch events with no real stylus pressure
   * will use simulated pressure based on movement speed.
   */
  public pressureSimulation: boolean;

  /**
   * The last pressure value sent to the brush.
   * Read this in the playground's pressure meter instead of calling
   * getPressure() again, avoiding double-advancing the simulator state.
   */
  public lastPressure: number = 0.5;

  private actionLog: CanvasAction[] = [];
  private isReplaying = false;
  private initialBaseLayerId: LayerId | null = null;

  constructor(options: CanvasOptions) {
    if (typeof options.canvas === "string") {
      const el = document.querySelector(options.canvas);
      if (!el || !(el instanceof HTMLCanvasElement)) {
        throw new Error(`Canvas element "${options.canvas}" not found`);
      }
      this.canvas = el;
    } else {
      this.canvas = options.canvas;
    }

    // If the caller provided an explicit document size, honour it (normalized
    // to positive integers). Otherwise the logical buffer will be initialised
    // to the element's display size multiplied by devicePixelRatio in setupCanvas().
    this.documentProvided = !!options.document;
    this.cssSizing = options.cssSizing ?? "none";
    this.willReadFrequently = options.willReadFrequently ?? true;

    if (options.document) {
      this.documentWidth = this.normalizeDimension(
        options.document.width,
        "document.width",
      );
      this.documentHeight = this.normalizeDimension(
        options.document.height,
        "document.height",
      );
    } else {
      this.documentWidth = 0;
      this.documentHeight = 0;
    }

    this.pressureSimulation = options.pressureSimulation ?? false;
    this.mousePressure = new MousePressure();

    this.setupCanvas();
    const initialBrushConfig =
      options.stabilizer !== undefined
        ? { ...options.brush, stabilizer: options.stabilizer }
        : options.brush;
    this.brush =
      options.willReadFrequently !== undefined
        ? new Brush(this.layers.getActive().canvas, initialBrushConfig, {
            willReadFrequently: this.willReadFrequently,
          })
        : new Brush(this.layers.getActive().canvas, initialBrushConfig);
    const maxHistory = Math.max(1, Math.floor(options.maxHistorySize ?? 30));
    this.history = new HistoryManager(
      maxHistory,
      this,
      options.historyCoalescing,
    );
    this.history.onHistoryChange = () => {
      this.cacheBelowValid = false;
      this.renderLayers();
      this.emitHistoryChange();
      this.emitStateChange();
    };
    this.brush.onRender = () => this.renderLayers();
    this.bindEvents();
    this.renderLayers();
  }

  // Private setup

  private normalizeDimension(value: number, label: string): number {
    if (!Number.isFinite(value) || value <= 0) {
      console.warn(
        `[Canvas] ${label} must be a positive finite number (received ${value}).`,
      );
      return 0;
    }
    const rounded = Math.max(1, Math.round(value));
    if (rounded !== value) {
      console.warn(
        `[Canvas] ${label} (${value}) was rounded to integer ${rounded}.`,
      );
    }
    return rounded;
  }

  private get2DContext(
    canvas: HTMLCanvasElement,
  ): CanvasRenderingContext2D | null {
    return canvas.getContext("2d", {
      willReadFrequently: this.willReadFrequently,
    });
  }

  private resetRenderState(ctx: CanvasRenderingContext2D): void {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.filter = "none";
  }

  private warnIfBoxModelOffsetsPointer(): void {
    if (
      this.warnedBoxModelOffset ||
      typeof window === "undefined" ||
      typeof window.getComputedStyle !== "function"
    ) {
      return;
    }
    const style = window.getComputedStyle(this.canvas);
    const hasOffset =
      parseFloat(style.paddingTop || "0") > 0 ||
      parseFloat(style.paddingRight || "0") > 0 ||
      parseFloat(style.paddingBottom || "0") > 0 ||
      parseFloat(style.paddingLeft || "0") > 0 ||
      parseFloat(style.borderTopWidth || "0") > 0 ||
      parseFloat(style.borderRightWidth || "0") > 0 ||
      parseFloat(style.borderBottomWidth || "0") > 0 ||
      parseFloat(style.borderLeftWidth || "0") > 0;
    if (hasOffset) {
      this.warnedBoxModelOffset = true;
      console.warn(
        "[Canvas] The <canvas> element has CSS padding or border, which can offset pointer coordinates. Consider moving borders/padding to a wrapper element or passing cssSizing.",
      );
    }
  }

  private flushPendingStroke(): void {
    if (this.pendingStrokeCommit || this.brush?.hasPendingPoints?.()) {
      this.brush?.flushSync?.();
    }
  }

  private resetPendingPointerState(): void {
    if (
      this.activePointerId !== null &&
      typeof this.canvas.hasPointerCapture === "function" &&
      typeof this.canvas.releasePointerCapture === "function"
    ) {
      try {
        if (this.canvas.hasPointerCapture(this.activePointerId)) {
          this.canvas.releasePointerCapture(this.activePointerId);
        }
      } catch {
        // Ignore DOMExceptions when capture is already released.
      }
    }
    this.isDrawing = false;
    this.activePointerId = null;
    this.currentStrokeLayerId = null;
    this.currentStrokePoints = [];
    this.cacheBelowValid = false;
    this.mousePressure.reset();
  }

  /**
   * Applies CSS display sizing rules to align the visible canvas box with the
   * logical document buffer cleanly.
   */
  public applyDisplaySize(mode?: CanvasCssSizing): void {
    const targetMode = mode ?? this.cssSizing;
    this.cssSizing = targetMode;

    this.canvas.style.touchAction = "none";
    this.canvas.style.userSelect = "none";

    if (targetMode === "none") {
      return;
    }

    this.canvas.style.display = "block";
    this.canvas.style.boxSizing = "content-box";

    if (targetMode === "exact") {
      this.canvas.style.width = `${this.documentWidth}px`;
      this.canvas.style.height = `${this.documentHeight}px`;
      this.canvas.style.maxWidth = "";
      this.canvas.style.maxHeight = "";
      this.canvas.style.aspectRatio = "";
    } else if (targetMode === "fit") {
      this.canvas.style.width = "auto";
      this.canvas.style.height = "auto";
      this.canvas.style.maxWidth = "100%";
      this.canvas.style.maxHeight = "100%";
      this.canvas.style.aspectRatio = `${this.documentWidth} / ${this.documentHeight}`;
    } else if (targetMode === "responsive") {
      this.canvas.style.width = "100%";
      this.canvas.style.height = "auto";
      this.canvas.style.maxWidth = "";
      this.canvas.style.maxHeight = "";
      this.canvas.style.aspectRatio = `${this.documentWidth} / ${this.documentHeight}`;
    }
  }

  public renderLayers(): void {
    const ctx = this.get2DContext(this.canvas);
    if (!ctx) return;

    this.resetRenderState(ctx);

    if (this.isDrawing) {
      if (!this.cacheBelowCanvas) {
        this.cacheBelowCanvas = document.createElement("canvas");
      }
      if (
        this.cacheBelowCanvas.width !== this.canvas.width ||
        this.cacheBelowCanvas.height !== this.canvas.height
      ) {
        this.cacheBelowCanvas.width = this.canvas.width;
        this.cacheBelowCanvas.height = this.canvas.height;
        this.cacheBelowValid = false;
      }

      const allLayers = this.layers.getAll();
      const activeLayer = this.layers.getActive();
      const activeIndex = allLayers.indexOf(activeLayer);

      if (!this.cacheBelowValid) {
        const bCtx = this.get2DContext(this.cacheBelowCanvas);
        if (bCtx) {
          this.resetRenderState(bCtx);
          bCtx.clearRect(
            0,
            0,
            this.cacheBelowCanvas.width,
            this.cacheBelowCanvas.height,
          );
          for (let i = 0; i < activeIndex; i++) {
            const layer = allLayers[i];
            if (!layer.visible) continue;
            bCtx.globalAlpha = layer.opacity;
            bCtx.globalCompositeOperation = layer.blendMode;
            bCtx.drawImage(layer.canvas, 0, 0);
          }
          this.resetRenderState(bCtx);
        }
        this.cacheBelowValid = true;
      }

      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

      // 1. Draw cached below layers
      ctx.drawImage(this.cacheBelowCanvas, 0, 0);

      // 2. Draw active layer
      if (activeLayer.visible) {
        ctx.globalAlpha = activeLayer.opacity;
        ctx.globalCompositeOperation = activeLayer.blendMode;
        ctx.drawImage(activeLayer.canvas, 0, 0);

        if (
          this.transformSession &&
          this.transformSession.isActive() &&
          this.transformSession.layerId === activeLayer.id
        ) {
          this.transformSession.render(ctx);
        }
      }

      // 3. Draw above layers
      for (let i = activeIndex + 1; i < allLayers.length; i++) {
        const layer = allLayers[i];
        if (!layer.visible) continue;
        ctx.globalAlpha = layer.opacity;
        ctx.globalCompositeOperation = layer.blendMode;
        ctx.drawImage(layer.canvas, 0, 0);

        if (
          this.transformSession &&
          this.transformSession.isActive() &&
          this.transformSession.layerId === layer.id
        ) {
          this.transformSession.render(ctx);
        }
      }

      this.resetRenderState(ctx);
    } else {
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

      for (const layer of this.layers.getAll()) {
        if (!layer.visible) continue;

        ctx.globalAlpha = layer.opacity;
        ctx.globalCompositeOperation = layer.blendMode;
        ctx.drawImage(layer.canvas, 0, 0);

        if (
          this.transformSession &&
          this.transformSession.isActive() &&
          this.transformSession.layerId === layer.id
        ) {
          this.transformSession.render(ctx);
        }
      }

      this.resetRenderState(ctx);
    }
  }

  private setupCanvas(): void {
    // Determine display size
    const rect = this.canvas.getBoundingClientRect();
    const dpr =
      typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;

    // If no explicit document size was provided, use the element size times DPR.
    if (
      !this.documentProvided ||
      this.documentWidth <= 0 ||
      this.documentHeight <= 0
    ) {
      this.documentWidth = Math.max(1, Math.round(rect.width * dpr));
      this.documentHeight = Math.max(1, Math.round(rect.height * dpr));
    }

    this.layers = new LayerManager(this.documentWidth, this.documentHeight, {
      willReadFrequently: this.willReadFrequently,
    });
    this.initialBaseLayerId = this.layers.getActive().id;
    this.selection = new Selection(this.documentWidth, this.documentHeight);
    this.selection.onSelectionChange = (snap) => {
      this.brush?.setSelectionMask?.(
        this.selection.isActive() ? this.selection.getMaskCanvas() : null,
      );
      this.emit("selection:change", snap);
      this.emitStateChange();
    };

    this.canvas.width = this.documentWidth;
    this.canvas.height = this.documentHeight;

    this.applyDisplaySize(this.cssSizing);
    this.warnIfBoxModelOffsetsPointer();

    const ctx = this.get2DContext(this.canvas);
    if (!ctx) throw new Error("Could not get 2D canvas context");
    this.resetRenderState(ctx);
  }

  /**
   * Resize the internal drawing buffer to match the element's display size.
   * Also reinitialises the brush context so the brush's offscreen canvases
   * match the new pixel buffer.
   */
  resize(): void {
    this.flushPendingStroke();
    this.resetPendingPointerState();

    const rect = this.canvas.getBoundingClientRect();
    const dpr =
      typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;

    this.documentWidth = Math.max(1, Math.round(rect.width * dpr));
    this.documentHeight = Math.max(1, Math.round(rect.height * dpr));

    this.layers.resize(this.documentWidth, this.documentHeight);
    this.selection.resize(this.documentWidth, this.documentHeight);

    this.canvas.width = this.documentWidth;
    this.canvas.height = this.documentHeight;

    const ctx = this.get2DContext(this.canvas);
    if (ctx) this.resetRenderState(ctx);

    // Reload brush context to reinitialise internal canvases
    this.brush.loadContext(this.layers.getActive().canvas);
    this.brush?.setSelectionMask?.(
      this.selection.isActive() ? this.selection.getMaskCanvas() : null,
    );
    this.renderLayers();
    this.emitStateChange();
  }

  /**
   * Subscribe to canvas events (change, stroke:start, stroke:end, history:change, layer:change).
   * Returns an unsubscribe callback for easy cleanup.
   */
  public on<K extends keyof CanvasEventMap>(
    event: K,
    listener: CanvasEventMap[K],
  ): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);

    return () => this.off(event, listener);
  }

  /**
   * Unsubscribe a listener from canvas events.
   */
  public off<K extends keyof CanvasEventMap>(
    event: K,
    listener: CanvasEventMap[K],
  ): void {
    const set = this.listeners.get(event);
    if (set) {
      set.delete(listener);
    }
  }

  private emit<K extends keyof CanvasEventMap>(
    event: K,
    ...args: Parameters<CanvasEventMap[K]>
  ): void {
    const set = this.listeners.get(event);
    if (set) {
      for (const listener of Array.from(set)) {
        try {
          (listener as (...args: unknown[]) => void)(...args);
        } catch (err) {
          console.error(`[Canvas] Error in "${event}" event listener:`, err);
        }
      }
    }
  }

  /**
   * Returns a synchronous snapshot of the current canvas state suitable for
   * reactive bindings like useSyncExternalStore.
   */
  public getSnapshot(): CanvasSnapshot {
    return Object.freeze({
      documentWidth: this.documentWidth,
      documentHeight: this.documentHeight,
      layers: this.getLayerSnapshots(),
      activeLayerId: this.layers.getActiveId() ?? "",
      history: this.history.getHistoryState(),
      selection: this.selection ? this.selection.getSnapshot() : null,
      transform: this.transformSession
        ? this.transformSession.getSnapshot()
        : null,
      clipboard: ClipboardStore.getSnapshot(),
    });
  }

  private emitHistoryChange(): void {
    this.emit("history:change", this.history.getHistoryState());
  }

  private emitStateChange(): void {
    this.emit("change", this.getSnapshot());
    this.emit(
      "layer:change",
      this.layers.getAll(),
      this.layers.getActiveId() ?? "",
    );
  }

  private bindEvents(): void {
    this.canvas.addEventListener("pointerdown", this.handlePointerDown);
    this.canvas.addEventListener("pointermove", this.handlePointerMove);
    this.canvas.addEventListener("pointercancel", this.handlePointerCancel);
    this.canvas.addEventListener(
      "lostpointercapture",
      this.handlePointerCancel,
    );
    window.addEventListener("pointerup", this.handlePointerUp);
  }

  private getPoint(
    e: PointerEvent,
    rect: DOMRect = this.canvas.getBoundingClientRect(),
  ) {
    const scaleX = rect.width > 0 ? this.canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? this.canvas.height / rect.height : 1;
    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * scaleY;

    // Real stylus pressure is only trusted for pen type with non-zero value.
    const hasRealPressure = e.pointerType === "pen" && e.pressure > 0;

    const pressure = hasRealPressure
      ? e.pressure
      : this.pressureSimulation
        ? this.mousePressure.getPressure(x, y)
        : 1;

    // Cache so the playground meter can read it without calling getPressure() again
    this.lastPressure = pressure;

    return { x, y, pressure };
  }

  private updateStrokeBounds(x: number, y: number): void {
    if (x < this.strokeMinX) this.strokeMinX = x;
    if (x > this.strokeMaxX) this.strokeMaxX = x;
    if (y < this.strokeMinY) this.strokeMinY = y;
    if (y > this.strokeMaxY) this.strokeMaxY = y;
  }

  /**
   * Returns the part of a drawing operation that intersects the document.
   * Keeping history patches inside the canvas prevents getImageData from
   * throwing for commands positioned completely outside the document.
   */
  private getPatchBounds(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
  ): { x: number; y: number; width: number; height: number } | null {
    const x = Math.max(0, Math.floor(minX));
    const y = Math.max(0, Math.floor(minY));
    const right = Math.min(this.documentWidth, Math.ceil(maxX));
    const bottom = Math.min(this.documentHeight, Math.ceil(maxY));

    if (x >= right || y >= bottom) return null;

    return { x, y, width: right - x, height: bottom - y };
  }

  private clampPatchBoundsToSelection(
    patch: { x: number; y: number; width: number; height: number } | null,
  ): { x: number; y: number; width: number; height: number } | null {
    if (!patch) return null;
    if (!this.hasSelection()) return patch;
    const sb = this.selection.getBounds();
    if (!sb) return patch;

    const x1 = Math.max(patch.x, sb.x);
    const y1 = Math.max(patch.y, sb.y);
    const x2 = Math.min(patch.x + patch.width, sb.x + sb.width);
    const y2 = Math.min(patch.y + patch.height, sb.y + sb.height);

    if (x2 <= x1 || y2 <= y1) {
      return null;
    }
    return {
      x: x1,
      y: y1,
      width: x2 - x1,
      height: y2 - y1,
    };
  }

  private getScratchCanvas(): HTMLCanvasElement {
    if (!this.scratchCanvas) {
      this.scratchCanvas = document.createElement("canvas");
    }
    if (
      this.scratchCanvas.width !== this.documentWidth ||
      this.scratchCanvas.height !== this.documentHeight
    ) {
      this.scratchCanvas.width = this.documentWidth;
      this.scratchCanvas.height = this.documentHeight;
    }
    return this.scratchCanvas;
  }

  private getStrokeBeforeCanvas(
    width: number,
    height: number,
  ): HTMLCanvasElement {
    if (!this.currentStrokeBeforeCanvas) {
      this.currentStrokeBeforeCanvas = document.createElement("canvas");
    }
    if (
      this.currentStrokeBeforeCanvas.width !== width ||
      this.currentStrokeBeforeCanvas.height !== height
    ) {
      this.currentStrokeBeforeCanvas.width = width;
      this.currentStrokeBeforeCanvas.height = height;
    }
    return this.currentStrokeBeforeCanvas;
  }

  private drawWithSelectionClip(
    ctx: CanvasRenderingContext2D,
    alphaLock: boolean | undefined,
    drawCallback: (targetCtx: CanvasRenderingContext2D) => void,
  ): void {
    if (this.hasSelection()) {
      const scratch = this.getScratchCanvas();
      const sCtx = scratch.getContext("2d");
      if (sCtx) {
        sCtx.clearRect(0, 0, this.documentWidth, this.documentHeight);
        drawCallback(sCtx);
        sCtx.save();
        sCtx.globalCompositeOperation = "destination-in";
        sCtx.drawImage(this.selection.getMaskCanvas(), 0, 0);
        sCtx.restore();

        ctx.save();
        if (alphaLock) {
          ctx.globalCompositeOperation = "source-atop";
        }
        ctx.drawImage(scratch, 0, 0);
        ctx.restore();
      }
    } else {
      ctx.save();
      if (alphaLock) {
        ctx.globalCompositeOperation = "source-atop";
      }
      drawCallback(ctx);
      ctx.restore();
    }
  }

  private handlePointerDown = (e: PointerEvent) => {
    if (this.isDrawing) return;

    this.flushPendingStroke();

    const activeLayer = this.layers.getActive();
    if (activeLayer.locked) {
      return;
    }
    this.brush.isAlphaLocked = activeLayer.alphaLock;
    this.brush.syncOriCanvas();

    this.isDrawing = true;
    this.activePointerId = e.pointerId;
    this.cacheBelowValid = false;
    this.mousePressure.reset();

    this.strokeMinX = Infinity;
    this.strokeMinY = Infinity;
    this.strokeMaxX = -Infinity;
    this.strokeMaxY = -Infinity;

    if (typeof this.canvas.setPointerCapture === "function") {
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // Pointer capture is a progressive enhancement. If the pointer ID is invalid/inactive,
        // or the environment (like JSDOM in tests) doesn't support it, we handle the exception gracefully.
      }
    }

    const ctx = activeLayer.canvas.getContext("2d");
    if (ctx) {
      const beforeCanvas = this.getStrokeBeforeCanvas(
        activeLayer.canvas.width,
        activeLayer.canvas.height,
      );
      const bCtx = this.get2DContext(beforeCanvas);
      if (bCtx) {
        this.resetRenderState(bCtx);
        bCtx.clearRect(0, 0, beforeCanvas.width, beforeCanvas.height);
        bCtx.drawImage(activeLayer.canvas, 0, 0);
      }
      this.currentStrokeLayerId = activeLayer.id;
    }

    const rect = this.canvas.getBoundingClientRect();
    const p = this.getPoint(e, rect);
    this.updateStrokeBounds(p.x, p.y);
    const point: StrokePoint = { x: p.x, y: p.y, pressure: p.pressure };
    this.currentStrokePoints = [point];
    if (activeLayer) {
      this.emit("stroke:start", {
        layerId: activeLayer.id,
        point,
      });
    }
    this.brush.putPoint(p.x, p.y, p.pressure);
    this.brush.render();
    this.renderLayers();
  };

  private handlePointerMove = (e: PointerEvent) => {
    if (
      !this.isDrawing ||
      (this.activePointerId !== null && e.pointerId !== this.activePointerId)
    )
      return;

    const coalesced = e.getCoalescedEvents?.();

    const events = coalesced && coalesced.length > 0 ? coalesced : [e];

    const rect = this.canvas.getBoundingClientRect();
    for (const ce of events) {
      const p = this.getPoint(ce, rect);
      this.updateStrokeBounds(p.x, p.y);
      this.currentStrokePoints.push({ x: p.x, y: p.y, pressure: p.pressure });
      this.brush.putPoint(p.x, p.y, p.pressure);
    }

    this.brush.render();
    this.renderLayers();
  };

  private commitStroke() {
    const beforeCanvas = this.currentStrokeBeforeCanvas;
    const layerId = this.currentStrokeLayerId;
    this.currentStrokeLayerId = null;

    const minX = this.strokeMinX;
    const minY = this.strokeMinY;
    const maxX = this.strokeMaxX;
    const maxY = this.strokeMaxY;

    const points = [...this.currentStrokePoints];
    this.currentStrokePoints = [];

    const brushSize = this.brush.config?.size ?? 10;
    const brushConfigSnapshot = { ...this.brush.config };

    const validMinX = minX === Infinity ? 0 : minX;
    const validMinY = minY === Infinity ? 0 : minY;
    const validMaxX = maxX === -Infinity ? this.documentWidth : maxX;
    const validMaxY = maxY === -Infinity ? this.documentHeight : maxY;

    const strokeBounds: StrokeBounds = {
      x: validMinX,
      y: validMinY,
      width: Math.max(0, validMaxX - validMinX),
      height: Math.max(0, validMaxY - validMinY),
    };

    this.pendingStrokeCommit = true;
    this.brush.finalizeStroke(() => {
      this.pendingStrokeCommit = false;
      if (beforeCanvas && layerId) {
        const layer = this.layers.getById(layerId);
        if (layer) {
          const afterCtx = layer.canvas.getContext("2d");
          const beforeCtx = beforeCanvas.getContext("2d");
          if (afterCtx && beforeCtx) {
            const padding = Math.max(50, Math.ceil(brushSize * 3));
            const patch = this.getPatchBounds(
              validMinX - padding,
              validMinY - padding,
              validMaxX + padding,
              validMaxY + padding,
            );

            if (patch) {
              const beforeSubData = beforeCtx.getImageData(
                patch.x,
                patch.y,
                patch.width,
                patch.height,
              );
              const afterSubData = afterCtx.getImageData(
                patch.x,
                patch.y,
                patch.width,
                patch.height,
              );

              this.history.push(
                new CanvasStateHistoryEntry(
                  layerId,
                  beforeSubData,
                  afterSubData,
                  this,
                  patch.x,
                  patch.y,
                ),
              );
            }
          }
        }
      }
      this.renderLayers();

      if (layerId) {
        if (points.length > 0) {
          const strokeAction: StrokeAction = {
            type: "stroke",
            layerId,
            brushConfig: brushConfigSnapshot,
            points,
          };
          this.recordAction(strokeAction);
        }
        this.emit("stroke:end", {
          layerId,
          bounds: strokeBounds,
          points,
        });
      }
      this.emitHistoryChange();
      this.emitStateChange();
    });
  }

  private handlePointerUp = (e?: PointerEvent) => {
    if (
      !this.isDrawing ||
      (e?.pointerId != null &&
        this.activePointerId !== null &&
        e.pointerId !== this.activePointerId)
    )
      return;

    this.isDrawing = false;
    this.activePointerId = null;
    this.cacheBelowValid = false;
    this.mousePressure.reset();

    if (e?.pointerId != null) {
      if (
        typeof this.canvas.hasPointerCapture === "function" &&
        typeof this.canvas.releasePointerCapture === "function"
      ) {
        try {
          if (this.canvas.hasPointerCapture(e.pointerId)) {
            this.canvas.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Gracefully ignore DOMExceptions if the pointer was already released or inactive.
        }
      }
    }

    this.commitStroke();
  };

  private handlePointerCancel = (e?: PointerEvent) => {
    if (
      !this.isDrawing ||
      (e?.pointerId != null &&
        this.activePointerId !== null &&
        e.pointerId !== this.activePointerId)
    )
      return;

    this.isDrawing = false;
    this.activePointerId = null;
    this.cacheBelowValid = false;
    this.mousePressure.reset();

    if (e?.pointerId != null) {
      if (
        typeof this.canvas.hasPointerCapture === "function" &&
        typeof this.canvas.releasePointerCapture === "function"
      ) {
        try {
          if (this.canvas.hasPointerCapture(e.pointerId)) {
            this.canvas.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Gracefully ignore DOMExceptions if the pointer was already released or inactive.
        }
      }
    }

    this.commitStroke();
  };

  // Public API

  public setActiveLayer(layerId: string): void {
    this.flushPendingStroke();
    this.layers.setActive(layerId);
    this.cacheBelowValid = false;

    const active = this.layers.getActive();
    this.brush.loadContext(active.canvas);
    this.brush.isAlphaLocked = active.alphaLock;
    this.renderLayers();
    this.emitStateChange();
  }

  public getLayers(): readonly Layer[] {
    return this.layers.getAll();
  }

  /**
   * Returns immutable snapshots of all layers in the document.
   */
  public getLayerSnapshots(): readonly LayerSnapshot[] {
    return typeof this.layers?.getLayerSnapshots === "function"
      ? this.layers.getLayerSnapshots()
      : (this.layers?.getAll().map((l) => l.toSnapshot()) ?? []);
  }

  public getActiveLayer(): Layer {
    return this.layers.getActive();
  }

  public getLayerById(id: string): Layer | undefined {
    return this.layers.getAll().find((l) => l.id === id);
  }

  public reorderLayers(ids: string[]): void {
    this.layers.reorderLayers(ids);
    this.cacheBelowValid = false;
    this.renderLayers();
    this.emitStateChange();
  }

  public createLayer(options?: CreateLayerOptions | string): Layer {
    const layer = this.layers.createLayer(options);
    const index = this.layers.getAll().indexOf(layer);
    this.cacheBelowValid = false;

    this.brush.loadContext(layer.canvas);
    this.brush.isAlphaLocked = layer.alphaLock;
    this.history.push(new LayerCreatedHistoryEntry(layer, this, index));

    this.recordAction({
      type: "createLayer",
      layerId: layer.id,
      name: layer.name,
      options: {
        visible: layer.visible,
        opacity: layer.opacity,
        blendMode: layer.blendMode,
        alphaLock: layer.alphaLock,
        locked: layer.locked,
      },
    });

    return layer;
  }

  public deleteLayer(layerId: string): void {
    const layer = this.layers.getById(layerId);
    const index = this.layers.getAll().indexOf(layer);
    const wasActive = this.layers.getActiveId() === layerId;

    this.layers.deleteLayer(layerId);
    if (wasActive) {
      const active = this.layers.getActive();
      this.brush.loadContext(active.canvas);
      this.brush.isAlphaLocked = active.alphaLock;
    }
    this.cacheBelowValid = false;

    this.history.push(
      new LayerDeletedHistoryEntry(layer, index, wasActive, this),
    );

    this.recordAction({
      type: "deleteLayer",
      layerId,
    });
  }

  public duplicateLayer(layerId: string): Layer {
    const layer = this.layers.duplicateLayer(layerId);
    const index = this.layers.getAll().indexOf(layer);
    this.brush.loadContext(layer.canvas);
    this.brush.isAlphaLocked = layer.alphaLock;
    this.cacheBelowValid = false;

    this.history.push(new LayerCreatedHistoryEntry(layer, this, index));

    this.recordAction({
      type: "duplicateLayer",
      layerId,
      newLayerId: layer.id,
    });

    return layer;
  }

  public moveLayer(layerId: string, targetIndex: number): void {
    const beforeIndex = this.layers.getAll().findIndex((l) => l.id === layerId);
    this.layers.moveLayer(layerId, targetIndex);
    const afterIndex = this.layers.getAll().findIndex((l) => l.id === layerId);
    this.cacheBelowValid = false;

    if (beforeIndex !== afterIndex) {
      this.history.push(
        new MoveLayerHistoryEntry(layerId, beforeIndex, afterIndex, this),
      );
      this.recordAction({
        type: "moveLayer",
        layerId,
        targetIndex,
      });
    } else {
      this.renderLayers();
      this.emitStateChange();
    }
  }

  public updateLayer(layerId: string, options: UpdateLayerOptions): Layer {
    const layer = this.layers.getById(layerId);

    const originalValues: Record<string, string | number | boolean> = {};
    const keys: (
      "name" | "visible" | "opacity" | "blendMode" | "alphaLock" | "locked"
    )[] = ["name", "visible", "opacity", "blendMode", "alphaLock", "locked"];
    for (const key of keys) {
      if (options[key] !== undefined) {
        originalValues[key] = layer[key];
      }
    }

    const updated = this.layers.updateLayer(layerId, options);
    if (layerId === this.layers.getActiveId()) {
      this.brush.isAlphaLocked = updated.alphaLock;
    }
    this.cacheBelowValid = false;

    let pushed = false;
    for (const key of keys) {
      if (options[key] !== undefined && originalValues[key] !== options[key]) {
        pushed = true;
        this.history.push(
          new LayerPropertyHistoryEntry(
            layerId,
            key,
            originalValues[key],
            options[key],
            this,
          ),
        );
      }
    }

    if (pushed) {
      this.recordAction({
        type: "setLayerProperties",
        layerId,
        properties: { ...options },
      });
    } else {
      this.renderLayers();
      this.emitStateChange();
    }
    return updated;
  }

  /**
   * Merges the specified layer (or active layer) down into the layer immediately below it.
   * Honors upper layer opacity and blend mode when visible, and pushes a single undoable entry.
   */
  public mergeDown(layerId?: LayerId): Layer {
    this.flushPendingStroke();
    if (this.isTransforming()) {
      this.commitTransform();
    }
    const targetId = layerId ?? this.layers.getActive().id;
    const beforeLayers = this.layers
      .getAll()
      .map((l) => LayerManager.cloneLayer(l));
    const beforeActiveId = this.layers.getActive().id;

    const merged = this.layers.mergeDown(targetId);
    const afterLayers = this.layers
      .getAll()
      .map((l) => LayerManager.cloneLayer(l));

    this.brush.loadContext(merged.canvas);
    this.brush.isAlphaLocked = merged.alphaLock;
    this.cacheBelowValid = false;

    this.history.push(
      new LayerStackHistoryEntry(
        beforeLayers,
        beforeActiveId,
        afterLayers,
        merged.id,
        this,
        `Merge layer "${targetId}" down`,
        "layer-merge",
      ),
    );

    this.recordAction({
      type: "mergeLayerDown",
      layerId: targetId,
    });

    return merged;
  }

  /**
   * Merges all visible layers into the bottom-most visible layer while keeping hidden
   * layers intact in their original stack order. Pushes a single undoable history entry
   * when two or more visible layers are merged.
   */
  public mergeVisible(): Layer {
    this.flushPendingStroke();
    if (this.isTransforming()) {
      this.commitTransform();
    }
    const visibleCount = this.layers.getAll().filter((l) => l.visible).length;
    if (visibleCount <= 1) {
      return this.layers.mergeVisible();
    }

    const beforeLayers = this.layers
      .getAll()
      .map((l) => LayerManager.cloneLayer(l));
    const beforeActiveId = this.layers.getActive().id;

    const merged = this.layers.mergeVisible();
    const afterLayers = this.layers
      .getAll()
      .map((l) => LayerManager.cloneLayer(l));

    this.brush.loadContext(merged.canvas);
    this.brush.isAlphaLocked = merged.alphaLock;
    this.cacheBelowValid = false;

    this.history.push(
      new LayerStackHistoryEntry(
        beforeLayers,
        beforeActiveId,
        afterLayers,
        merged.id,
        this,
        "Merge visible layers",
        "layer-merge",
      ),
    );

    this.recordAction({
      type: "mergeVisible",
    });

    return merged;
  }

  /**
   * Flattens all visible layers into a single "Background" layer, optionally filling
   * beneath them with a solid background color. Hidden layers are discarded.
   * Pushes a single undoable history entry restoring the full previous layer stack.
   */
  public flatten(backgroundColor?: string): Layer {
    this.flushPendingStroke();
    if (this.isTransforming()) {
      this.commitTransform();
    }
    const beforeLayers = this.layers
      .getAll()
      .map((l) => LayerManager.cloneLayer(l));
    const beforeActiveId = this.layers.getActive().id;

    const flattened = this.layers.flatten(backgroundColor);
    const afterLayers = this.layers
      .getAll()
      .map((l) => LayerManager.cloneLayer(l));

    this.brush.loadContext(flattened.canvas);
    this.brush.isAlphaLocked = flattened.alphaLock;
    this.cacheBelowValid = false;

    this.history.push(
      new LayerStackHistoryEntry(
        beforeLayers,
        beforeActiveId,
        afterLayers,
        flattened.id,
        this,
        "Flatten layers",
        "layer-flatten",
      ),
    );

    this.recordAction({
      type: "flatten",
      backgroundColor,
    });

    return flattened;
  }

  clear(): void {
    this.flushPendingStroke();
    this.resetPendingPointerState();

    const activeLayer = this.layers.getActive();
    if (activeLayer.locked) {
      throw new Error("Active layer is locked");
    }
    const ctx = activeLayer.canvas.getContext("2d");
    if (ctx) {
      this.resetRenderState(ctx);
      let patch = this.getPatchBounds(
        0,
        0,
        activeLayer.canvas.width,
        activeLayer.canvas.height,
      );
      if (this.hasSelection()) {
        patch = this.clampPatchBoundsToSelection(patch);
      }
      if (!patch) return;

      const beforeData = ctx.getImageData(
        patch.x,
        patch.y,
        patch.width,
        patch.height,
      );

      if (this.hasSelection()) {
        ctx.save();
        ctx.globalCompositeOperation = "destination-out";
        ctx.drawImage(this.selection.getMaskCanvas(), 0, 0);
        ctx.restore();
        this.brush.syncOriCanvas();
        this.cacheBelowValid = false;
        this.renderLayers();
        this.emitStateChange();
      } else {
        this.brush.clear();
      }

      const afterData = ctx.getImageData(
        patch.x,
        patch.y,
        patch.width,
        patch.height,
      );
      this.history.pushPatch({
        layerId: activeLayer.id,
        beforeData,
        afterData,
        x: patch.x,
        y: patch.y,
        description: "Clear layer",
      });
    } else {
      this.brush.clear();
      this.cacheBelowValid = false;
      this.renderLayers();
      this.emitStateChange();
    }

    this.recordAction({
      type: "clearLayer",
      layerId: activeLayer.id,
    });
  }

  undo(): void {
    this.flushPendingStroke();
    this.resetPendingPointerState();
    this.history.undo();
  }

  redo(): void {
    this.flushPendingStroke();
    this.resetPendingPointerState();
    this.history.redo();
  }

  // HistoryContext implementation
  public getLayer(layerId: string): Layer | undefined {
    try {
      return this.layers.getById(layerId);
    } catch {
      return undefined;
    }
  }

  public getBrush(): Brush {
    return this.brush;
  }

  public deleteLayerOnly(layerId: string): void {
    const activeLayerId = this.layers.getActiveId();
    this.layers.removeLayerOnly(layerId);
    if (activeLayerId === layerId) {
      const active = this.layers.getActive();
      this.brush.loadContext(active.canvas);
      this.brush.isAlphaLocked = active.alphaLock;
    }
    this.cacheBelowValid = false;
  }

  public insertLayerOnly(layer: Layer, index: number): void {
    this.layers.addLayerAt(layer, index);
    this.cacheBelowValid = false;
  }

  public moveLayerOnly(layerId: string, index: number): void {
    this.layers.moveLayer(layerId, index);
    this.cacheBelowValid = false;
  }

  public replaceLayersOnly(layers: Layer[], activeLayerId: string): void {
    this.layers.replaceAllLayers(layers, activeLayerId);
    const active = this.layers.getActive();
    this.brush.loadContext(active.canvas);
    this.brush.isAlphaLocked = active.alphaLock;
    this.cacheBelowValid = false;
  }

  setSmooth(enabled: boolean): void {
    this.brush.isSmooth = enabled;
  }
  setSpacing(enabled: boolean): void {
    this.brush.isSpacing = enabled;
  }
  setEraser(enabled: boolean): void {
    this.brush.isEraser = enabled;
    if (this.brush.config) {
      this.brush.config.eraser = enabled;
    }
  }

  loadConfig(config: BrushConfig): void {
    this.brush.loadConfig(config);
  }

  loadImage(img: HTMLImageElement | HTMLCanvasElement | string): Promise<void> {
    return this.brush.loadImageAsync(img);
  }

  /**
   * Change the logical document size.
   *
   * By default, this preserves existing layer artwork (lossless crop/pad) but resets the undo stack
   * because previous undo/redo states will no longer match the new canvas dimensions.
   * If `clearArtwork` is set to true, it will additionally clear all artwork on the layers.
   *
   * It does NOT change any CSS on the canvas element;
   * sizing the element on screen is the caller's responsibility.
   *
   * @example
   * painter.setDocumentSize(768, 1024); // crops/pads existing layers, clears undo stack
   * painter.setDocumentSize(768, 1024, true); // clears all artwork completely, clears undo stack
   */
  setDocumentSize(width: number, height: number, clearArtwork = false): void {
    if (
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0
    ) {
      console.warn("[Canvas] setDocumentSize: width and height must be > 0");
      return;
    }

    this.flushPendingStroke();
    this.resetPendingPointerState();

    const nextW = this.normalizeDimension(width, "setDocumentSize.width");
    const nextH = this.normalizeDimension(height, "setDocumentSize.height");

    if (clearArtwork) {
      this.layers.clear();
    }
    this.layers.resize(nextW, nextH);
    this.selection.resize(nextW, nextH);
    this.documentWidth = nextW;
    this.documentHeight = nextH;

    // Resize the pixel buffer
    this.canvas.width = nextW;
    this.canvas.height = nextH;
    this.applyDisplaySize(this.cssSizing);

    const ctx = this.get2DContext(this.canvas);
    if (ctx) this.resetRenderState(ctx);

    this.brush.loadContext(this.layers.getActive().canvas);
    this.brush?.setSelectionMask?.(
      this.selection.isActive() ? this.selection.getMaskCanvas() : null,
    );
    this.history.clear();
    this.cacheBelowValid = false;
    this.renderLayers();
    this.emitHistoryChange();
    this.emitStateChange();
  }

  /**
   * Resets all layers to a single clean base layer without mutating the saved action log.
   * Clears selections, transformations, and undo/redo history.
   */
  public resetArtwork(): void {
    if (this.transformSession) {
      try {
        this.cancelTransform();
      } catch {
        // ignore
      }
      this.transformSession = null;
    }

    if (this.selection.isActive()) {
      this.selection.clear();
    }

    const baseLayer = this.layers.resetToSingleLayer(
      this.initialBaseLayerId ?? undefined,
    );
    this.brush.loadContext(baseLayer.canvas);
    this.brush.setSelectionMask(null);
    this.brush.clear();

    this.history.clear();
    this.cacheBelowValid = false;

    this.renderLayers();
    this.emit("layer:change", this.layers.getAll(), baseLayer.id);
    this.emitHistoryChange();
    this.emitStateChange();
  }

  /**
   * Export the complete canvas document state including width, height,
   * layer metadata, and serialized layer bitmaps.
   */
  public async exportDocument(
    options?: ExportDocumentOptions,
  ): Promise<FuderuDocument> {
    this.flushPendingStroke();
    const format = options?.bitmap ?? "png";
    const mimeType = `image/${format}`;
    const quality = options?.quality;

    const serializedLayers: SerializedLayer[] = this.layers
      .getAll()
      .map((layer) => {
        let exportCanvas = layer.canvas;
        if (
          this.transformSession &&
          this.transformSession.isActive() &&
          this.transformSession.layerId === layer.id
        ) {
          const tempCanvas = document.createElement("canvas");
          tempCanvas.width = layer.canvas.width;
          tempCanvas.height = layer.canvas.height;
          const tCtx = tempCanvas.getContext("2d");
          if (tCtx) {
            tCtx.drawImage(layer.canvas, 0, 0);
            this.transformSession.render(tCtx, false);
            exportCanvas = tempCanvas;
          }
        }
        return {
          id: layer.id,
          name: layer.name,
          visible: layer.visible,
          opacity: layer.opacity,
          blendMode: layer.blendMode,
          alphaLock: layer.alphaLock,
          locked: layer.locked,
          dataUrl: exportCanvas.toDataURL(mimeType, quality),
        };
      });

    return {
      version: 1,
      width: this.documentWidth,
      height: this.documentHeight,
      layers: serializedLayers,
      activeLayerId: this.layers.getActiveId() ?? undefined,
    };
  }

  /**
   * Import and atomically load a complete canvas document.
   * Recreates all layers, loads bitmap graphics asynchronously, and sets active layer.
   */
  public async importDocument(
    rawDocument: FuderuDocument | unknown,
  ): Promise<void> {
    const document = migrateDocument(rawDocument);

    const loadedLayers: Layer[] = [];

    for (const sLayer of document.layers) {
      const layer = new Layer({
        id: sLayer.id,
        name: sLayer.name,
        width: document.width,
        height: document.height,
        visible: sLayer.visible,
        opacity: sLayer.opacity,
        blendMode: sLayer.blendMode,
        alphaLock: sLayer.alphaLock,
        locked: sLayer.locked,
      });

      if (sLayer.dataUrl) {
        await new Promise<void>((resolve, reject) => {
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.onload = () => {
            layer.ctx.drawImage(img, 0, 0);
            resolve();
          };
          img.onerror = (err) => {
            reject(
              new Error(
                `Failed to load image for layer "${sLayer.name || sLayer.id}": ${err}`,
              ),
            );
          };
          img.src = sLayer.dataUrl;
        });
      }

      loadedLayers.push(layer);
    }

    if (this.transformSession) {
      if (this.transformSession.isActive()) {
        try {
          const tLayer = this.getLayerById(this.transformSession.layerId);
          if (tLayer) this.transformSession.cancel(tLayer);
        } catch {
          // ignore
        }
      }
      this.transformSession = null;
    }

    this.flushPendingStroke();
    this.resetPendingPointerState();

    this.documentWidth = Math.max(1, Math.round(document.width));
    this.documentHeight = Math.max(1, Math.round(document.height));

    this.canvas.width = this.documentWidth;
    this.canvas.height = this.documentHeight;
    this.applyDisplaySize(this.cssSizing);

    const ctx = this.get2DContext(this.canvas);
    if (ctx) this.resetRenderState(ctx);

    this.selection.resize(this.documentWidth, this.documentHeight);
    if (this.selection.isActive()) {
      this.selection.clear();
    }

    this.layers.replaceAllLayers(loadedLayers, document.activeLayerId);
    const activeLayer = this.layers.getActive();
    this.brush.loadContext(activeLayer.canvas);
    this.brush.isAlphaLocked = activeLayer.alphaLock;
    this.brush.setSelectionMask(null);
    this.history.clear();
    this.cacheBelowValid = false;
    this.renderLayers();
    this.emitHistoryChange();
    this.emitStateChange();
  }

  /**
   * Export a flattened composite PNG image of the artwork.
   */
  public async exportPNG(options?: ExportPNGOptions): Promise<string> {
    this.flushPendingStroke();
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = this.documentWidth;
    exportCanvas.height = this.documentHeight;
    const ctx = exportCanvas.getContext("2d");
    if (!ctx) {
      throw new Error("Could not create 2D context for PNG export");
    }

    if (options?.includeBackground) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
    }

    for (const layer of this.layers.getAll()) {
      if (!layer.visible) continue;
      ctx.globalAlpha = layer.opacity;
      ctx.globalCompositeOperation = layer.blendMode;
      ctx.drawImage(layer.canvas, 0, 0);

      if (
        this.transformSession &&
        this.transformSession.isActive() &&
        this.transformSession.layerId === layer.id
      ) {
        this.transformSession.render(ctx, false);
      }
    }

    return exportCanvas.toDataURL("image/png", options?.quality);
  }

  /* -------------------------------------------------------------------------- */
  /*                      Native Commands for Raster Operations                 */
  /* -------------------------------------------------------------------------- */

  public clearActiveLayer(): void {
    this.clear();
  }

  public fillActiveLayer(color: string): void {
    const activeLayer = this.layers.getActive();
    if (activeLayer.locked) {
      throw new Error("Active layer is locked");
    }
    const ctx = activeLayer.canvas.getContext("2d");
    if (!ctx) return;

    const w = activeLayer.canvas.width;
    const h = activeLayer.canvas.height;
    let patch = this.getPatchBounds(0, 0, w, h);
    if (this.hasSelection()) {
      patch = this.clampPatchBoundsToSelection(patch);
    }
    if (!patch) return;

    const beforeData = ctx.getImageData(
      patch.x,
      patch.y,
      patch.width,
      patch.height,
    );

    this.drawWithSelectionClip(ctx, activeLayer.alphaLock, (tCtx) => {
      tCtx.fillStyle = color;
      tCtx.fillRect(0, 0, w, h);
    });

    const afterData = ctx.getImageData(
      patch.x,
      patch.y,
      patch.width,
      patch.height,
    );

    this.history.pushPatch({
      layerId: activeLayer.id,
      beforeData,
      afterData,
      x: patch.x,
      y: patch.y,
      description: `Fill layer with ${color}`,
    });

    this.cacheBelowValid = false;
    this.brush.syncOriCanvas();
    this.renderLayers();
    this.emitStateChange();

    this.recordAction({
      type: "fillLayer",
      layerId: activeLayer.id,
      color,
    });
  }

  public getColorAt(
    x: number,
    y: number,
    scope: "activeLayer" | "composite" = "composite",
  ): ColorSample {
    const px = Math.floor(x);
    const py = Math.floor(y);

    const ctx =
      scope === "activeLayer"
        ? this.layers.getActive().canvas.getContext("2d")
        : this.canvas.getContext("2d");

    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;

    if (
      ctx &&
      px >= 0 &&
      py >= 0 &&
      px < this.documentWidth &&
      py < this.documentHeight
    ) {
      const imgData = ctx.getImageData(px, py, 1, 1);
      r = imgData.data[0];
      g = imgData.data[1];
      b = imgData.data[2];
      a = imgData.data[3];
    }

    const hex = `#${r.toString(16).padStart(2, "0")}${g
      .toString(16)
      .padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
    const alphaNormalized = (a / 255).toFixed(2).replace(/\.?0+$/, "") || "0";
    const rgba = `rgba(${r}, ${g}, ${b}, ${alphaNormalized})`;

    return {
      r,
      g,
      b,
      a,
      hex,
      rgba,
    };
  }

  public floodFill(
    x: number,
    y: number,
    color: string,
    tolerance: number = 0,
  ): void {
    const activeLayer = this.layers.getActive();
    if (activeLayer.locked) {
      throw new Error("Active layer is locked");
    }
    const ctx = activeLayer.canvas.getContext("2d");
    if (!ctx) return;

    const width = activeLayer.canvas.width;
    const height = activeLayer.canvas.height;
    const startX = Math.floor(x);
    const startY = Math.floor(y);

    if (startX < 0 || startX >= width || startY < 0 || startY >= height) {
      return;
    }

    if (this.hasSelection() && !this.selection.containsPoint(startX, startY)) {
      return;
    }

    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;

    const [fillR, fillG, fillB, fillA] = parseCssColor(color);

    const startIdx = (startY * width + startX) * 4;
    const targetR = data[startIdx];
    const targetG = data[startIdx + 1];
    const targetB = data[startIdx + 2];
    const targetA = data[startIdx + 3];

    if (activeLayer.alphaLock && targetA === 0) {
      return;
    }

    if (
      Math.abs(fillR - targetR) <= tolerance &&
      Math.abs(fillG - targetG) <= tolerance &&
      Math.abs(fillB - targetB) <= tolerance &&
      (activeLayer.alphaLock || Math.abs(fillA - targetA) <= tolerance)
    ) {
      return;
    }

    const visited = new Uint8Array(width * height);
    const stack: number[] = [startX, startY];
    const maskData = this.hasSelection() ? this.selection.getMaskData() : null;

    let minX = startX;
    let maxX = startX;
    let minY = startY;
    let maxY = startY;

    while (stack.length > 0) {
      const cy = stack.pop()!;
      const cx = stack.pop()!;
      const idx = cy * width + cx;

      if (visited[idx]) continue;
      visited[idx] = 1;

      if (maskData && maskData[idx * 4 + 3] <= 128) {
        continue;
      }

      const pIdx = idx * 4;
      const r = data[pIdx];
      const g = data[pIdx + 1];
      const b = data[pIdx + 2];
      const a = data[pIdx + 3];

      if (activeLayer.alphaLock && a === 0) {
        continue;
      }

      if (
        Math.abs(r - targetR) <= tolerance &&
        Math.abs(g - targetG) <= tolerance &&
        Math.abs(b - targetB) <= tolerance &&
        Math.abs(a - targetA) <= tolerance
      ) {
        data[pIdx] = fillR;
        data[pIdx + 1] = fillG;
        data[pIdx + 2] = fillB;
        if (!activeLayer.alphaLock) {
          data[pIdx + 3] = fillA;
        }

        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        if (cx > 0 && !visited[idx - 1]) {
          stack.push(cx - 1, cy);
        }
        if (cx < width - 1 && !visited[idx + 1]) {
          stack.push(cx + 1, cy);
        }
        if (cy > 0 && !visited[idx - width]) {
          stack.push(cx, cy - 1);
        }
        if (cy < height - 1 && !visited[idx + width]) {
          stack.push(cx, cy + 1);
        }
      }
    }

    let patch = this.getPatchBounds(minX, minY, maxX + 1, maxY + 1);
    if (this.hasSelection()) {
      patch = this.clampPatchBoundsToSelection(patch);
    }
    if (!patch) return;

    const beforeData = ctx.getImageData(
      patch.x,
      patch.y,
      patch.width,
      patch.height,
    );

    ctx.putImageData(imgData, 0, 0);

    const afterData = ctx.getImageData(
      patch.x,
      patch.y,
      patch.width,
      patch.height,
    );

    this.history.pushPatch({
      layerId: activeLayer.id,
      beforeData,
      afterData,
      x: patch.x,
      y: patch.y,
      description: "Flood fill",
    });

    this.cacheBelowValid = false;
    this.brush.syncOriCanvas();
    this.renderLayers();
    this.emitStateChange();

    this.recordAction({
      type: "floodFill",
      layerId: activeLayer.id,
      x: startX,
      y: startY,
      color,
      tolerance,
    });
  }

  public drawRectangle(options: DrawRectangleOptions): void {
    const activeLayer = this.layers.getActive();
    if (activeLayer.locked) {
      throw new Error("Active layer is locked");
    }
    const ctx = activeLayer.canvas.getContext("2d");
    if (!ctx) return;

    const {
      x,
      y,
      width,
      height,
      fillColor = "#000000",
      strokeColor,
      strokeWidth = 1,
      fill = true,
      stroke = strokeColor !== undefined,
      cornerRadius = 0,
    } = options;

    const sw = stroke ? strokeWidth : 0;
    let patch = this.getPatchBounds(
      Math.min(x, x + width) - sw - 2,
      Math.min(y, y + height) - sw - 2,
      Math.max(x, x + width) + sw + 2,
      Math.max(y, y + height) + sw + 2,
    );
    if (this.hasSelection()) {
      patch = this.clampPatchBoundsToSelection(patch);
    }
    if (!patch) return;

    const beforeData = ctx.getImageData(
      patch.x,
      patch.y,
      patch.width,
      patch.height,
    );

    this.drawWithSelectionClip(ctx, activeLayer.alphaLock, (tCtx) => {
      if (fill) tCtx.fillStyle = fillColor;
      if (stroke) {
        tCtx.strokeStyle = strokeColor ?? fillColor;
        tCtx.lineWidth = strokeWidth;
      }

      if (cornerRadius > 0 && typeof tCtx.roundRect === "function") {
        tCtx.beginPath();
        tCtx.roundRect(x, y, width, height, cornerRadius);
        if (fill) tCtx.fill();
        if (stroke) tCtx.stroke();
      } else {
        if (fill) tCtx.fillRect(x, y, width, height);
        if (stroke) {
          tCtx.beginPath();
          tCtx.rect(x, y, width, height);
          tCtx.stroke();
        }
      }
    });

    const afterData = ctx.getImageData(
      patch.x,
      patch.y,
      patch.width,
      patch.height,
    );

    this.history.pushPatch({
      layerId: activeLayer.id,
      beforeData,
      afterData,
      x: patch.x,
      y: patch.y,
      description: "Draw rectangle",
    });

    this.cacheBelowValid = false;
    this.brush.syncOriCanvas();
    this.renderLayers();
    this.emitStateChange();

    this.recordAction({
      type: "drawRectangle",
      layerId: activeLayer.id,
      options: { ...options },
    });
  }

  public drawEllipse(options: DrawEllipseOptions): void {
    const activeLayer = this.layers.getActive();
    if (activeLayer.locked) {
      throw new Error("Active layer is locked");
    }
    const ctx = activeLayer.canvas.getContext("2d");
    if (!ctx) return;

    const {
      x,
      y,
      radiusX,
      radiusY,
      rotation = 0,
      fillColor = "#000000",
      strokeColor,
      strokeWidth = 1,
      fill = true,
      stroke = strokeColor !== undefined,
    } = options;

    const sw = stroke ? strokeWidth : 0;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const extentX = Math.hypot(radiusX * cos, radiusY * sin);
    const extentY = Math.hypot(radiusX * sin, radiusY * cos);
    let patch = this.getPatchBounds(
      x - extentX - sw - 2,
      y - extentY - sw - 2,
      x + extentX + sw + 2,
      y + extentY + sw + 2,
    );
    if (this.hasSelection()) {
      patch = this.clampPatchBoundsToSelection(patch);
    }
    if (!patch) return;

    const beforeData = ctx.getImageData(
      patch.x,
      patch.y,
      patch.width,
      patch.height,
    );

    this.drawWithSelectionClip(ctx, activeLayer.alphaLock, (tCtx) => {
      if (fill) tCtx.fillStyle = fillColor;
      if (stroke) {
        tCtx.strokeStyle = strokeColor ?? fillColor;
        tCtx.lineWidth = strokeWidth;
      }

      tCtx.beginPath();
      tCtx.ellipse(x, y, radiusX, radiusY, rotation, 0, Math.PI * 2);

      if (fill) tCtx.fill();
      if (stroke) tCtx.stroke();
    });

    const afterData = ctx.getImageData(
      patch.x,
      patch.y,
      patch.width,
      patch.height,
    );

    this.history.pushPatch({
      layerId: activeLayer.id,
      beforeData,
      afterData,
      x: patch.x,
      y: patch.y,
      description: "Draw ellipse",
    });

    this.cacheBelowValid = false;
    this.brush.syncOriCanvas();
    this.renderLayers();
    this.emitStateChange();

    this.recordAction({
      type: "drawEllipse",
      layerId: activeLayer.id,
      options: { ...options },
    });
  }

  public drawLine(options: DrawLineOptions): void {
    const activeLayer = this.layers.getActive();
    if (activeLayer.locked) {
      throw new Error("Active layer is locked");
    }
    const ctx = activeLayer.canvas.getContext("2d");
    if (!ctx) return;

    const {
      x1,
      y1,
      x2,
      y2,
      strokeColor = "#000000",
      strokeWidth = 1,
      lineCap = "round",
    } = options;

    const sw = strokeWidth;
    let patch = this.getPatchBounds(
      Math.min(x1, x2) - sw - 2,
      Math.min(y1, y2) - sw - 2,
      Math.max(x1, x2) + sw + 2,
      Math.max(y1, y2) + sw + 2,
    );
    if (this.hasSelection()) {
      patch = this.clampPatchBoundsToSelection(patch);
    }
    if (!patch) return;

    const beforeData = ctx.getImageData(
      patch.x,
      patch.y,
      patch.width,
      patch.height,
    );

    this.drawWithSelectionClip(ctx, activeLayer.alphaLock, (tCtx) => {
      tCtx.strokeStyle = strokeColor;
      tCtx.lineWidth = strokeWidth;
      tCtx.lineCap = lineCap;

      tCtx.beginPath();
      tCtx.moveTo(x1, y1);
      tCtx.lineTo(x2, y2);
      tCtx.stroke();
    });

    const afterData = ctx.getImageData(
      patch.x,
      patch.y,
      patch.width,
      patch.height,
    );

    this.history.pushPatch({
      layerId: activeLayer.id,
      beforeData,
      afterData,
      x: patch.x,
      y: patch.y,
      description: "Draw line",
    });

    this.cacheBelowValid = false;
    this.brush.syncOriCanvas();
    this.renderLayers();
    this.emitStateChange();

    this.recordAction({
      type: "drawLine",
      layerId: activeLayer.id,
      options: { ...options },
    });
  }

  public drawText(
    text: string,
    x: number,
    y: number,
    style?: TextStyleOptions,
  ): void {
    const activeLayer = this.layers.getActive();
    if (activeLayer.locked) {
      throw new Error("Active layer is locked");
    }
    const ctx = activeLayer.canvas.getContext("2d");
    if (!ctx || !text) return;

    const {
      fontSize = 24,
      fontFamily = "sans-serif",
      fontWeight = "normal",
      fontStyle = "normal",
      color = "#000000",
      align = "left",
      baseline = "top",
      maxWidth,
    } = style ?? {};

    const metricsCtx = this.getScratchCanvas().getContext("2d") ?? ctx;
    metricsCtx.font = `${fontStyle} ${fontWeight} ${fontSize}px ${fontFamily}`;
    const metrics = metricsCtx.measureText(text);
    const textWidth = maxWidth
      ? Math.min(metrics.width, maxWidth)
      : metrics.width;
    const fontHeight = fontSize * 1.5;

    let left = x;
    if (align === "center") left = x - textWidth / 2;
    else if (align === "right" || align === "end") left = x - textWidth;

    let top = y;
    if (baseline === "middle") top = y - fontHeight / 2;
    else if (baseline === "bottom" || baseline === "alphabetic")
      top = y - fontHeight;

    let patch = this.getPatchBounds(
      left - 5,
      top - 5,
      left + textWidth + 5,
      top + fontHeight + 5,
    );
    if (this.hasSelection()) {
      patch = this.clampPatchBoundsToSelection(patch);
    }
    if (!patch) {
      return;
    }

    const beforeData = ctx.getImageData(
      patch.x,
      patch.y,
      patch.width,
      patch.height,
    );

    this.drawWithSelectionClip(ctx, activeLayer.alphaLock, (tCtx) => {
      tCtx.font = `${fontStyle} ${fontWeight} ${fontSize}px ${fontFamily}`;
      tCtx.fillStyle = color;
      tCtx.textAlign = align;
      tCtx.textBaseline = baseline;

      if (maxWidth !== undefined) {
        tCtx.fillText(text, x, y, maxWidth);
      } else {
        tCtx.fillText(text, x, y);
      }
    });

    const afterData = ctx.getImageData(
      patch.x,
      patch.y,
      patch.width,
      patch.height,
    );

    this.history.pushPatch({
      layerId: activeLayer.id,
      beforeData,
      afterData,
      x: patch.x,
      y: patch.y,
      description: `Draw text "${text}"`,
    });

    this.cacheBelowValid = false;
    this.brush.syncOriCanvas();
    this.renderLayers();
    this.emitStateChange();

    this.recordAction({
      type: "drawText",
      layerId: activeLayer.id,
      text,
      x,
      y,
      options: style ? { ...style } : undefined,
    });
  }

  /**
   * Appends a serializable action to the canvas operation log and emits "action:record"
   * (and "stroke:record" if the action is a stroke).
   */
  public recordAction(action: CanvasAction): void {
    if (this.isReplaying) return;

    if (!action.id) {
      action.id = `act-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
    }
    if (!action.timestamp) {
      action.timestamp = Date.now();
    }

    this.actionLog.push(action);
    this.emit("action:record", action);
    if (action.type === "stroke") {
      this.emit("stroke:record", action);
    }
  }

  /**
   * Returns a copy of the serializable canvas action log recorded so far.
   */
  public getActionLog(): CanvasAction[] {
    return [...this.actionLog];
  }

  /**
   * Clears the internal action log.
   */
  public clearActionLog(): void {
    this.actionLog = [];
  }

  /**
   * Replays a single serializable CanvasAction onto the canvas.
   */
  public async replayAction(action: CanvasAction): Promise<void> {
    const previousReplaying = this.isReplaying;
    this.isReplaying = true;
    try {
      switch (action.type) {
        case "stroke": {
          const layer =
            this.getLayerById(action.layerId) ?? this.layers.getActive();
          if (!layer || layer.locked) break;
          this.setActiveLayer(layer.id);
          const savedConfig = { ...this.brush.config };
          if (action.brushConfig) {
            this.loadConfig(action.brushConfig);
          }
          if (action.points && action.points.length > 0) {
            this.brush.isAlphaLocked = layer.alphaLock;
            this.brush.syncOriCanvas();

            this.strokeMinX = Infinity;
            this.strokeMinY = Infinity;
            this.strokeMaxX = -Infinity;
            this.strokeMaxY = -Infinity;

            if (typeof document !== "undefined") {
              const beforeCanvas = this.getStrokeBeforeCanvas(
                layer.canvas.width,
                layer.canvas.height,
              );
              const bCtx = beforeCanvas.getContext("2d");
              if (bCtx) {
                bCtx.clearRect(0, 0, beforeCanvas.width, beforeCanvas.height);
                bCtx.drawImage(layer.canvas, 0, 0);
              }
            }
            this.currentStrokeLayerId = layer.id;
            this.currentStrokePoints = [...action.points];

            for (const p of action.points) {
              this.updateStrokeBounds(p.x, p.y);
              this.brush.putPoint(p.x, p.y, p.pressure ?? 1);
            }
            this.commitStroke();
            this.brush.render();
            await this.brush.flush();
            this.renderLayers();
          }
          this.loadConfig(savedConfig);
          break;
        }
        case "floodFill": {
          const layer =
            this.getLayerById(action.layerId) ?? this.layers.getActive();
          if (layer) {
            this.setActiveLayer(layer.id);
            this.floodFill(action.x, action.y, action.color, action.tolerance);
          }
          break;
        }
        case "drawRectangle": {
          const layer =
            this.getLayerById(action.layerId) ?? this.layers.getActive();
          if (layer) {
            this.setActiveLayer(layer.id);
            this.drawRectangle(action.options);
          }
          break;
        }
        case "drawEllipse": {
          const layer =
            this.getLayerById(action.layerId) ?? this.layers.getActive();
          if (layer) {
            this.setActiveLayer(layer.id);
            this.drawEllipse(action.options);
          }
          break;
        }
        case "drawLine": {
          const layer =
            this.getLayerById(action.layerId) ?? this.layers.getActive();
          if (layer) {
            this.setActiveLayer(layer.id);
            this.drawLine(action.options);
          }
          break;
        }
        case "drawText": {
          const layer =
            this.getLayerById(action.layerId) ?? this.layers.getActive();
          if (layer) {
            this.setActiveLayer(layer.id);
            this.drawText(action.text, action.x, action.y, action.options);
          }
          break;
        }
        case "clearLayer": {
          const layer =
            this.getLayerById(action.layerId) ?? this.layers.getActive();
          if (layer) {
            this.setActiveLayer(layer.id);
            this.clearActiveLayer();
          }
          break;
        }
        case "fillLayer": {
          const layer =
            this.getLayerById(action.layerId) ?? this.layers.getActive();
          if (layer) {
            this.setActiveLayer(layer.id);
            this.fillActiveLayer(action.color);
          }
          break;
        }
        case "createLayer": {
          if (!action.layerId || !this.getLayerById(action.layerId)) {
            this.createLayer({
              id: action.layerId,
              name: action.name,
              ...action.options,
            });
          }
          break;
        }
        case "deleteLayer": {
          if (this.getLayerById(action.layerId)) {
            this.deleteLayer(action.layerId);
          }
          break;
        }
        case "moveLayer": {
          if (this.getLayerById(action.layerId)) {
            this.moveLayer(action.layerId, action.targetIndex);
          }
          break;
        }
        case "setLayerProperties": {
          const layer =
            this.getLayerById(action.layerId) ?? this.layers.getActive();
          if (layer) {
            this.updateLayer(layer.id, action.properties);
          }
          break;
        }
        case "duplicateLayer": {
          if (this.getLayerById(action.layerId)) {
            this.duplicateLayer(action.layerId);
          }
          break;
        }
        case "mergeLayerDown": {
          const all = this.layers.getAll();
          const idx = all.findIndex((l) => l.id === action.layerId);
          if (idx > 0 && !all[idx].locked && !all[idx - 1].locked) {
            this.mergeDown(action.layerId);
          }
          break;
        }
        case "mergeVisible": {
          const visible = this.layers.getAll().filter((l) => l.visible);
          if (visible.length > 0 && !visible.some((l) => l.locked)) {
            this.mergeVisible();
          }
          break;
        }
        case "flatten": {
          if (!this.layers.getAll().some((l) => l.locked)) {
            this.flatten(action.backgroundColor);
          }
          break;
        }
        case "selectRectangle": {
          this.selectRectangle(
            action.x,
            action.y,
            action.width,
            action.height,
            action.mode,
          );
          break;
        }
        case "selectEllipse": {
          this.selectEllipse(
            action.cx,
            action.cy,
            action.radiusX,
            action.radiusY,
            action.rotation,
            action.mode,
          );
          break;
        }
        case "selectLasso": {
          this.selectLasso(action.points, action.mode);
          break;
        }
        case "selectAll": {
          this.selectAllSelection();
          break;
        }
        case "clearSelection": {
          this.clearSelection();
          break;
        }
        case "invertSelection": {
          this.invertSelection();
          break;
        }
        case "transform": {
          const layer =
            this.getLayerById(action.layerId) ?? this.layers.getActive();
          if (layer && !layer.locked) {
            this.setActiveLayer(layer.id);
            const session = new TransformSession(
              layer,
              action.isSelection ? this.selection : null,
            );
            session.applyOptions(action.options);
            session.commit(layer, action.isSelection ? this.selection : null);
            this.cacheBelowValid = false;
            this.brush.syncOriCanvas();
            this.renderLayers();
            this.emitStateChange();
          }
          break;
        }
        case "copy": {
          const layer =
            this.getLayerById(action.layerId) ?? this.layers.getActive();
          if (layer) {
            this.copy({ layerId: layer.id });
          }
          break;
        }
        case "cut": {
          const layer =
            this.getLayerById(action.layerId) ?? this.layers.getActive();
          if (layer && !layer.locked) {
            this.cut({ layerId: layer.id });
          }
          break;
        }
        case "paste": {
          this.paste({
            targetLayerId: action.targetLayerId,
            x: action.x,
            y: action.y,
            createLayer: action.createLayer,
            newLayerName: action.newLayerName,
            asSelection: action.asSelection,
            asTransform: action.asTransform,
          });
          break;
        }
      }
    } finally {
      this.isReplaying = previousReplaying;
    }
  }

  /**
   * Replays an array of serializable CanvasActions onto the canvas.
   */
  public async replay(
    actionLog: CanvasAction[],
    options?: ReplayOptions,
  ): Promise<void> {
    const total = actionLog.length;
    if (total === 0) return;

    const speed = options?.speed ?? 0;
    const delayMs =
      options?.delayMs ??
      (speed > 0 ? Math.max(10, Math.floor(100 / speed)) : 0);

    for (let i = 0; i < total; i++) {
      const action = actionLog[i];
      options?.onAction?.(action, i, total);
      options?.onProgress?.((i + 1) / total, i + 1, total);

      await this.replayAction(action);

      if (delayMs > 0 && i < total - 1) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  /* -------------------------------------------------------------------------- */
  /*                            Selection Tools API                             */
  /* -------------------------------------------------------------------------- */

  public selectRectangle(
    x: number,
    y: number,
    width: number,
    height: number,
    mode?: SelectionMode,
  ): void {
    this.selection.selectRectangle(x, y, width, height, mode);
    this.recordAction({
      type: "selectRectangle",
      x,
      y,
      width,
      height,
      mode,
    });
  }

  public selectEllipse(
    cx: number,
    cy: number,
    radiusX: number,
    radiusY: number,
    rotation: number = 0,
    mode?: SelectionMode,
  ): void {
    this.selection.selectEllipse(cx, cy, radiusX, radiusY, rotation, mode);
    this.recordAction({
      type: "selectEllipse",
      cx,
      cy,
      radiusX,
      radiusY,
      rotation,
      mode,
    });
  }

  public selectLasso(points: SelectionPoint[], mode?: SelectionMode): void {
    this.selection.selectLasso(points, mode);
    this.recordAction({
      type: "selectLasso",
      points: points.map((p) => ({ x: p.x, y: p.y })),
      mode,
    });
  }

  public selectAllSelection(): void {
    this.selection.selectAll();
    this.recordAction({
      type: "selectAll",
    });
  }

  public selectAll(): void {
    this.selectAllSelection();
  }

  public clearSelection(): void {
    this.selection.clear();
    this.recordAction({
      type: "clearSelection",
    });
  }

  public deselect(): void {
    this.clearSelection();
  }

  public invertSelection(): void {
    this.selection.invert();
    this.recordAction({
      type: "invertSelection",
    });
  }

  public hasSelection(): boolean {
    return this.selection.isActive();
  }

  public getSelectionBounds(): SelectionBounds | null {
    return this.selection.getBounds();
  }

  public renderSelectionOutline(
    ctx: CanvasRenderingContext2D,
    options?: SelectionOutlineOptions,
  ): void {
    this.selection.renderOutline(ctx, options);
  }

  /* -------------------------------------------------------------------------- */
  /*                           Transformation API                               */
  /* -------------------------------------------------------------------------- */

  /**
   * Begins an interactive floating transformation session on the active layer (or specified layer).
   * If a selection is active, lifts only the selected pixels into the floating session.
   */
  public beginTransform(layerId?: LayerId): TransformSession {
    const targetLayer = layerId
      ? this.getLayerById(layerId)
      : this.layers.getActive();

    if (!targetLayer) {
      throw new Error(`Target layer not found`);
    }
    if (targetLayer.locked) {
      throw new Error("Cannot transform locked layer");
    }

    if (this.transformSession && this.transformSession.isActive()) {
      this.commitTransform();
    }

    this.setActiveLayer(targetLayer.id);
    const session = new TransformSession(targetLayer, this.selection);
    this.transformSession = session;

    this.cacheBelowValid = false;
    this.brush.syncOriCanvas();
    this.renderLayers();
    this.emit("transform:start", session.getSnapshot());
    this.emitStateChange();

    return session;
  }

  public getTransformSession(): TransformSession | null {
    return this.transformSession && this.transformSession.isActive()
      ? this.transformSession
      : null;
  }

  public isTransforming(): boolean {
    return !!(this.transformSession && this.transformSession.isActive());
  }

  public commitTransform(): void {
    if (!this.transformSession || !this.transformSession.isActive()) {
      return;
    }

    const session = this.transformSession;
    const targetLayer = this.getLayerById(session.layerId);
    if (!targetLayer) {
      session.cancel(this.layers.getActive());
      this.transformSession = null;
      return;
    }

    const res = session.commit(targetLayer, this.selection);

    this.history.pushPatch({
      layerId: targetLayer.id,
      beforeData: res.beforeData,
      afterData: res.afterData,
      x: res.patchBounds.x,
      y: res.patchBounds.y,
      description: "Transform",
    });

    this.recordAction({
      type: "transform",
      layerId: targetLayer.id,
      options: {
        translation: { ...session.translation },
        scale: { ...session.scale },
        rotation: session.rotation,
        origin: { ...session.origin },
      },
      isSelection: session.isSelection,
    });

    this.transformSession = null;
    this.cacheBelowValid = false;
    this.brush.syncOriCanvas();
    this.renderLayers();
    this.emit("transform:end");
    this.emitStateChange();
  }

  public cancelTransform(): void {
    if (!this.transformSession || !this.transformSession.isActive()) {
      return;
    }

    const session = this.transformSession;
    const targetLayer = this.getLayerById(session.layerId);
    if (targetLayer) {
      session.cancel(targetLayer);
    }

    this.transformSession = null;
    this.cacheBelowValid = false;
    this.brush.syncOriCanvas();
    this.renderLayers();
    this.emit("transform:end");
    this.emitStateChange();
  }

  public transform(options: TransformOptions, layerId?: LayerId): void {
    if (this.transformSession && this.transformSession.isActive()) {
      this.transformSession.applyOptions(options);
      this.renderLayers();
      this.emit("transform:change", this.transformSession.getSnapshot());
      this.emitStateChange();
    } else {
      const session = this.beginTransform(layerId);
      session.applyOptions(options);
      this.commitTransform();
    }
  }

  public flipHorizontal(layerId?: LayerId): void {
    if (this.transformSession && this.transformSession.isActive()) {
      this.transformSession.flipHorizontal();
      this.renderLayers();
      this.emit("transform:change", this.transformSession.getSnapshot());
      this.emitStateChange();
    } else {
      const session = this.beginTransform(layerId);
      session.flipHorizontal();
      this.commitTransform();
    }
  }

  public flipVertical(layerId?: LayerId): void {
    if (this.transformSession && this.transformSession.isActive()) {
      this.transformSession.flipVertical();
      this.renderLayers();
      this.emit("transform:change", this.transformSession.getSnapshot());
      this.emitStateChange();
    } else {
      const session = this.beginTransform(layerId);
      session.flipVertical();
      this.commitTransform();
    }
  }

  public rotate(angleRad: number, layerId?: LayerId): void {
    if (this.transformSession && this.transformSession.isActive()) {
      this.transformSession.rotate(angleRad);
      this.renderLayers();
      this.emit("transform:change", this.transformSession.getSnapshot());
      this.emitStateChange();
    } else {
      const session = this.beginTransform(layerId);
      session.rotate(angleRad);
      this.commitTransform();
    }
  }

  public scale(sx: number, sy: number, layerId?: LayerId): void {
    if (this.transformSession && this.transformSession.isActive()) {
      this.transformSession.scaleBy(sx, sy);
      this.renderLayers();
      this.emit("transform:change", this.transformSession.getSnapshot());
      this.emitStateChange();
    } else {
      const session = this.beginTransform(layerId);
      session.scaleBy(sx, sy);
      this.commitTransform();
    }
  }

  public translate(dx: number, dy: number, layerId?: LayerId): void {
    if (this.transformSession && this.transformSession.isActive()) {
      this.transformSession.translate(dx, dy);
      this.renderLayers();
      this.emit("transform:change", this.transformSession.getSnapshot());
      this.emitStateChange();
    } else {
      const session = this.beginTransform(layerId);
      session.translate(dx, dy);
      this.commitTransform();
    }
  }

  public renderTransformBox(
    ctx: CanvasRenderingContext2D,
    options?: TransformBoxOptions,
  ): void {
    if (this.transformSession && this.transformSession.isActive()) {
      this.transformSession.renderTransformBox(ctx, options);
    }
  }

  /* -------------------------------------------------------------------------- */
  /*                            Clipboard Pipeline                              */
  /* -------------------------------------------------------------------------- */

  private calculateLayerAABB(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
  ): { x: number; y: number; width: number; height: number } | null {
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const alpha = data[(y * w + x) * 4 + 3];
        if (alpha > 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX < minX || maxY < minY) {
      return null;
    }

    return {
      x: minX,
      y: minY,
      width: maxX - minX + 1,
      height: maxY - minY + 1,
    };
  }

  /**
   * Copies the active selection (or active layer's non-empty bounds) to the clipboard.
   */
  public copy(options?: CopyOptions): ClipboardData | null {
    const targetLayer = options?.layerId
      ? this.getLayerById(options.layerId)
      : this.layers.getActive();

    if (!targetLayer) return null;

    const layerCtx = targetLayer.canvas.getContext("2d");
    if (!layerCtx) return null;

    const docW = targetLayer.canvas.width;
    const docH = targetLayer.canvas.height;
    const hasSel = this.hasSelection();

    let clipX: number;
    let clipY: number;
    let clipW: number;
    let clipH: number;

    if (hasSel) {
      const bounds = this.selection.getBounds();
      if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
        return null;
      }
      clipX = bounds.x;
      clipY = bounds.y;
      clipW = bounds.width;
      clipH = bounds.height;
    } else {
      const aabb = this.calculateLayerAABB(layerCtx, docW, docH);
      if (!aabb || aabb.width <= 0 || aabb.height <= 0) {
        return null;
      }
      clipX = aabb.x;
      clipY = aabb.y;
      clipW = aabb.width;
      clipH = aabb.height;
    }

    const tempCanvas = document.createElement("canvas");
    tempCanvas.width = Math.max(1, clipW);
    tempCanvas.height = Math.max(1, clipH);
    const tempCtx = tempCanvas.getContext("2d");
    if (!tempCtx) return null;

    tempCtx.drawImage(
      targetLayer.canvas,
      clipX,
      clipY,
      clipW,
      clipH,
      0,
      0,
      clipW,
      clipH,
    );

    let maskData: ImageData | null = null;
    if (hasSel) {
      tempCtx.save();
      tempCtx.globalCompositeOperation = "destination-in";
      tempCtx.drawImage(this.selection.getMaskCanvas(), -clipX, -clipY);
      tempCtx.restore();

      const maskSliceCanvas = document.createElement("canvas");
      maskSliceCanvas.width = Math.max(1, clipW);
      maskSliceCanvas.height = Math.max(1, clipH);
      const mCtx = maskSliceCanvas.getContext("2d");
      if (mCtx) {
        mCtx.drawImage(this.selection.getMaskCanvas(), -clipX, -clipY);
        maskData = mCtx.getImageData(0, 0, clipW, clipH);
      }
    }

    const imageData = tempCtx.getImageData(0, 0, clipW, clipH);
    const clipboardData: ClipboardData = {
      width: clipW,
      height: clipH,
      x: clipX,
      y: clipY,
      imageData,
      maskData,
      sourceLayerId: targetLayer.id,
      timestamp: Date.now(),
    };

    ClipboardStore.set(clipboardData);

    this.recordAction({
      type: "copy",
      layerId: targetLayer.id,
      isSelection: hasSel,
    });

    this.emit("clipboard:copy", clipboardData);
    this.emitStateChange();

    return clipboardData;
  }

  /**
   * Cuts the active selection (or active layer content) into the clipboard,
   * clearing the region from the layer and pushing an undoable history patch.
   */
  public cut(options?: CutOptions): ClipboardData | null {
    const targetLayer = options?.layerId
      ? this.getLayerById(options.layerId)
      : this.layers.getActive();

    if (!targetLayer) return null;
    if (targetLayer.locked) {
      throw new Error("Cannot cut from locked layer");
    }

    const layerCtx = targetLayer.canvas.getContext("2d");
    if (!layerCtx) return null;

    const data = this.copy(options);
    if (!data) return null;

    const beforeData = layerCtx.getImageData(
      data.x,
      data.y,
      data.width,
      data.height,
    );

    if (this.hasSelection()) {
      layerCtx.save();
      layerCtx.globalCompositeOperation = "destination-out";
      layerCtx.drawImage(this.selection.getMaskCanvas(), 0, 0);
      layerCtx.restore();
    } else {
      layerCtx.clearRect(data.x, data.y, data.width, data.height);
    }

    const afterData = layerCtx.getImageData(
      data.x,
      data.y,
      data.width,
      data.height,
    );

    this.history.pushPatch({
      layerId: targetLayer.id,
      beforeData,
      afterData,
      x: data.x,
      y: data.y,
      description: "Cut",
    });

    this.cacheBelowValid = false;
    this.brush.syncOriCanvas();
    this.renderLayers();

    this.recordAction({
      type: "cut",
      layerId: targetLayer.id,
      isSelection: this.hasSelection(),
    });

    this.emit("clipboard:cut", data);
    this.emitStateChange();

    return data;
  }

  /**
   * Pastes clipboard content onto target layer or a new layer, with optional
   * selection marquee or interactive floating transform integration.
   */
  public paste(options?: PasteOptions): PasteResult | null {
    const data = options?.clipboardData ?? ClipboardStore.get();
    if (!data) return null;

    let targetLayer: Layer | undefined;

    if (options?.createLayer) {
      targetLayer = this.createLayer(options.newLayerName ?? "Pasted Layer");
    } else {
      targetLayer = options?.targetLayerId
        ? this.getLayerById(options.targetLayerId)
        : this.layers.getActive();
    }

    if (!targetLayer) return null;
    if (targetLayer.locked) {
      throw new Error("Cannot paste onto locked layer");
    }

    const layerCtx = targetLayer.canvas.getContext("2d");
    if (!layerCtx) return null;

    this.setActiveLayer(targetLayer.id);

    const dstX = options?.x !== undefined ? options.x : data.x;
    const dstY = options?.y !== undefined ? options.y : data.y;

    const docW = targetLayer.canvas.width;
    const docH = targetLayer.canvas.height;

    const minX = Math.max(0, Math.min(docW, dstX));
    const minY = Math.max(0, Math.min(docH, dstY));
    const maxX = Math.max(0, Math.min(docW, dstX + data.width));
    const maxY = Math.max(0, Math.min(docH, dstY + data.height));

    const patchW = Math.max(1, maxX - minX);
    const patchH = Math.max(1, maxY - minY);

    const beforeData = layerCtx.getImageData(minX, minY, patchW, patchH);

    const tempCanvas = document.createElement("canvas");
    tempCanvas.width = data.width;
    tempCanvas.height = data.height;
    const tempCtx = tempCanvas.getContext("2d");
    if (tempCtx) {
      tempCtx.putImageData(data.imageData, 0, 0);
    }

    layerCtx.save();
    if (targetLayer.alphaLock) {
      layerCtx.globalCompositeOperation = "source-atop";
    }
    layerCtx.drawImage(tempCanvas, dstX, dstY);
    layerCtx.restore();

    const afterData = layerCtx.getImageData(minX, minY, patchW, patchH);

    this.history.pushPatch({
      layerId: targetLayer.id,
      beforeData,
      afterData,
      x: minX,
      y: minY,
      description: "Paste",
    });

    if (options?.asSelection) {
      this.selectRectangle(dstX, dstY, data.width, data.height, "replace");
    }

    this.cacheBelowValid = false;
    this.brush.syncOriCanvas();
    this.renderLayers();

    if (options?.asTransform) {
      this.beginTransform(targetLayer.id);
    }

    this.recordAction({
      type: "paste",
      targetLayerId: targetLayer.id,
      x: dstX,
      y: dstY,
      createLayer: false,
      newLayerName: options?.newLayerName,
      asSelection: options?.asSelection,
      asTransform: options?.asTransform,
    });

    this.emit("clipboard:paste", data);
    this.emitStateChange();

    return {
      layerId: targetLayer.id,
      x: dstX,
      y: dstY,
      width: data.width,
      height: data.height,
    };
  }

  public getClipboard(): ClipboardData | null {
    return ClipboardStore.get();
  }

  public hasClipboard(): boolean {
    return ClipboardStore.has();
  }

  public clearClipboard(): void {
    ClipboardStore.clear();
    this.emitStateChange();
  }

  /**
   * Copies active selection or layer region to the system clipboard via Web Clipboard API.
   */
  public async copyToSystemClipboard(): Promise<boolean> {
    const data = this.copy();
    if (!data) return false;
    if (typeof navigator === "undefined" || !navigator.clipboard) return false;

    const blob = await ClipboardStore.toBlob(data);
    if (!blob || typeof ClipboardItem === "undefined") return false;

    try {
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": blob }),
      ]);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Reads an image from the system clipboard and pastes it into the canvas.
   */
  public async pasteFromSystemClipboard(
    options?: PasteOptions,
  ): Promise<PasteResult | null> {
    if (typeof navigator === "undefined" || !navigator.clipboard) {
      return this.paste(options);
    }

    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find((t) => t.startsWith("image/"));
        if (imageType) {
          const blob = await item.getType(imageType);
          const data = await ClipboardStore.fromBlob(
            blob,
            options?.x ?? 0,
            options?.y ?? 0,
          );
          if (data) {
            return this.paste({
              ...options,
              clipboardData: data,
            });
          }
        }
      }
    } catch {
      // Fall back to internal clipboard
    }

    return this.paste(options);
  }

  destroy(): void {
    this.flushPendingStroke();
    if (this.transformSession && this.transformSession.isActive()) {
      this.cancelTransform();
    }
    this.canvas.removeEventListener("pointerdown", this.handlePointerDown);
    this.canvas.removeEventListener("pointermove", this.handlePointerMove);
    this.canvas.removeEventListener("pointercancel", this.handlePointerCancel);
    this.canvas.removeEventListener(
      "lostpointercapture",
      this.handlePointerCancel,
    );
    window.removeEventListener("pointerup", this.handlePointerUp);
    this.listeners.clear();
    this.resetPendingPointerState();
    this.pendingStrokeCommit = false;

    if (this.currentStrokeBeforeCanvas) {
      this.currentStrokeBeforeCanvas.width = 0;
      this.currentStrokeBeforeCanvas.height = 0;
      this.currentStrokeBeforeCanvas = null;
    }
    if (this.scratchCanvas) {
      this.scratchCanvas.width = 0;
      this.scratchCanvas.height = 0;
      this.scratchCanvas = null;
    }
    if (this.cacheBelowCanvas) {
      this.cacheBelowCanvas.width = 0;
      this.cacheBelowCanvas.height = 0;
      this.cacheBelowCanvas = null;
    }
  }
}
