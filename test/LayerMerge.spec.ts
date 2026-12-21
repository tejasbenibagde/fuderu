import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Canvas } from "../src/Canvas";
import {
  installCanvas2DMock,
  type Canvas2DMockEnvironment,
} from "./helpers/mockCanvas2D";

describe("Layer Merge & Flatten Commands", () => {
  let canvasEnv: Canvas2DMockEnvironment;

  beforeEach(() => {
    canvasEnv = installCanvas2DMock();
    document.body.replaceChildren();
    vi.spyOn(
      HTMLCanvasElement.prototype,
      "getBoundingClientRect",
    ).mockImplementation(() => ({
      width: 40,
      height: 40,
      top: 0,
      left: 0,
      right: 40,
      bottom: 40,
      x: 0,
      y: 0,
      toJSON: () => {},
    }));
  });

  afterEach(() => {
    canvasEnv.restore();
    vi.restoreAllMocks();
  });

  const createCanvasInstance = () => {
    const el = document.createElement("canvas");
    document.body.appendChild(el);
    return new Canvas({ canvas: el, document: { width: 40, height: 40 } });
  };

  it("mergeDown composites upper layer onto lower with opacity/blendMode and undoes/redoes in one step", () => {
    const painter = createCanvasInstance();
    const base = painter.getActiveLayer();
    base.ctx.fillStyle = "#ff0000";
    base.ctx.fillRect(0, 0, 20, 20);

    const upper = painter.createLayer({
      name: "Overlay",
      opacity: 0.5,
      blendMode: "source-over",
    });
    upper.ctx.fillStyle = "#0000ff";
    upper.ctx.fillRect(10, 0, 20, 20);

    const merged = painter.mergeDown(upper.id);

    expect(painter.getLayers()).toHaveLength(1);
    expect(merged.id).toBe(base.id);
    expect(painter.getActiveLayer().id).toBe(base.id);

    // Non-overlapping base region stays pure red
    expect(canvasEnv.getPixel(merged.canvas, 5, 5)).toEqual([255, 0, 0, 255]);
    // Upper-only region has blue drawn with 0.5 opacity
    expect(canvasEnv.getPixel(merged.canvas, 25, 5)[2]).toBe(255);
    expect(canvasEnv.getPixel(merged.canvas, 25, 5)[3]).toBeGreaterThan(100);
    expect(canvasEnv.getPixel(merged.canvas, 25, 5)[3]).toBeLessThan(160);

    // Recorded action uses mergeLayerDown
    const lastAction = painter.getActionLog().at(-1);
    expect(lastAction).toMatchObject({
      type: "mergeLayerDown",
      layerId: upper.id,
    });

    // Single undo restores both layers and original pixels
    painter.undo();
    expect(painter.getLayers()).toHaveLength(2);
    expect(painter.getActiveLayer().id).toBe(upper.id);
    expect(canvasEnv.getPixel(painter.getLayers()[0].canvas, 25, 5)).toEqual([
      0, 0, 0, 0,
    ]);

    // Single redo reapplies merge
    painter.redo();
    expect(painter.getLayers()).toHaveLength(1);
    expect(canvasEnv.getPixel(painter.getLayers()[0].canvas, 25, 5)[2]).toBe(
      255,
    );
  });

  it("mergeDown skips hidden upper layer pixels and enforces bottom/locked guards", () => {
    const painter = createCanvasInstance();
    const base = painter.getActiveLayer();

    expect(() => painter.mergeDown(base.id)).toThrow(
      "Cannot merge down the bottom layer",
    );
    expect(() => painter.mergeDown("missing-id")).toThrow("Layer not found");

    const hidden = painter.createLayer({ name: "Hidden", visible: false });
    hidden.ctx.fillStyle = "#00ff00";
    hidden.ctx.fillRect(0, 0, 10, 10);

    painter.mergeDown(hidden.id);
    expect(painter.getLayers()).toHaveLength(1);
    expect(canvasEnv.getPixel(painter.getActiveLayer().canvas, 5, 5)).toEqual([
      0, 0, 0, 0,
    ]);

    const lockedUpper = painter.createLayer({ name: "Locked", locked: true });
    expect(() => painter.mergeDown(lockedUpper.id)).toThrow(
      "Cannot merge locked layers",
    );
  });

  it("mergeVisible merges only visible layers, preserves hidden layers, and supports undo/redo", () => {
    const painter = createCanvasInstance();
    const base = painter.getActiveLayer();
    base.ctx.fillStyle = "#ff0000";
    base.ctx.fillRect(0, 0, 10, 10);

    const hidden = painter.createLayer({ name: "Hidden", visible: false });
    hidden.ctx.fillStyle = "#0000ff";
    hidden.ctx.fillRect(0, 0, 10, 10);

    const top = painter.createLayer({ name: "Top", visible: true });
    top.ctx.fillStyle = "#00ff00";
    top.ctx.fillRect(10, 0, 10, 10);

    const merged = painter.mergeVisible();

    expect(painter.getLayers()).toHaveLength(2);
    expect(painter.getLayers()[0].id).toBe(base.id);
    expect(painter.getLayers()[1].id).toBe(hidden.id);
    expect(painter.getLayers()[1].visible).toBe(false);
    expect(canvasEnv.getPixel(merged.canvas, 5, 5)).toEqual([255, 0, 0, 255]);
    expect(canvasEnv.getPixel(merged.canvas, 15, 5)).toEqual([0, 255, 0, 255]);

    const lastAction = painter.getActionLog().at(-1);
    expect(lastAction).toMatchObject({ type: "mergeVisible" });

    painter.undo();
    expect(painter.getLayers()).toHaveLength(3);
    expect(painter.getLayers()[1].id).toBe(hidden.id);
    expect(painter.getLayers()[2].id).toBe(top.id);

    painter.redo();
    expect(painter.getLayers()).toHaveLength(2);
  });

  it("mergeVisible handles single visible layer no-op, no visible layers, and locked layers", () => {
    const painter = createCanvasInstance();
    const base = painter.getActiveLayer();

    const histBefore = painter.history.getHistoryState().length;
    expect(painter.mergeVisible().id).toBe(base.id);
    expect(painter.history.getHistoryState().length).toBe(histBefore);

    painter.updateLayer(base.id, { visible: false });
    expect(() => painter.mergeVisible()).toThrow("No visible layers to merge");

    painter.updateLayer(base.id, { visible: true });
    painter.createLayer({ name: "Locked", visible: true, locked: true });
    expect(() => painter.mergeVisible()).toThrow("Cannot merge locked layers");
  });

  it("flatten discards hidden layers, fills optional backgroundColor, supports undo/redo, and replays", async () => {
    const painter = createCanvasInstance();
    const base = painter.getActiveLayer();
    base.ctx.fillStyle = "#ff0000";
    base.ctx.fillRect(0, 0, 10, 10);

    const hidden = painter.createLayer({ name: "Hidden", visible: false });
    hidden.ctx.fillStyle = "#0000ff";
    hidden.ctx.fillRect(20, 20, 10, 10);

    const top = painter.createLayer({ name: "Top", visible: true });
    top.ctx.fillStyle = "#00ff00";
    top.ctx.fillRect(10, 0, 10, 10);

    const flattened = painter.flatten("#ffffff");

    expect(painter.getLayers()).toHaveLength(1);
    expect(flattened.name).toBe("Background");
    expect(canvasEnv.getPixel(flattened.canvas, 5, 5)).toEqual([
      255, 0, 0, 255,
    ]);
    expect(canvasEnv.getPixel(flattened.canvas, 15, 5)).toEqual([
      0, 255, 0, 255,
    ]);
    // Hidden layer discarded -> shows white background color
    expect(canvasEnv.getPixel(flattened.canvas, 25, 25)).toEqual([
      255, 255, 255, 255,
    ]);

    const log = painter.getActionLog();
    expect(log.at(-1)).toMatchObject({
      type: "flatten",
      backgroundColor: "#ffffff",
    });

    painter.undo();
    expect(painter.getLayers()).toHaveLength(3);
    expect(painter.getLayers()[1].id).toBe(hidden.id);
    expect(painter.getLayers()[2].id).toBe(top.id);

    painter.redo();
    expect(painter.getLayers()).toHaveLength(1);

    // Locked guard
    painter.createLayer({ name: "Locked", locked: true });
    expect(() => painter.flatten()).toThrow(
      "Cannot flatten document with locked layers",
    );

    // Action replay for mergeLayerDown, mergeVisible, flatten
    const replayCanvas = createCanvasInstance();
    const rBase = replayCanvas.getActiveLayer();
    const rTop = replayCanvas.createLayer({ name: "Replay Top" });
    rTop.ctx.fillStyle = "#00ff00";
    rTop.ctx.fillRect(0, 0, 5, 5);
    await replayCanvas.replayAction({
      type: "mergeLayerDown",
      layerId: rTop.id,
    });
    expect(replayCanvas.getLayers()).toHaveLength(1);
    expect(canvasEnv.getPixel(rBase.canvas, 2, 2)).toEqual([0, 255, 0, 255]);

    replayCanvas.createLayer({ name: "Replay Visible" });
    await replayCanvas.replayAction({ type: "mergeVisible" });
    expect(replayCanvas.getLayers()).toHaveLength(1);

    replayCanvas.createLayer({ name: "Replay Flatten", visible: false });
    await replayCanvas.replayAction({
      type: "flatten",
      backgroundColor: "#112233",
    });
    expect(replayCanvas.getLayers()).toHaveLength(1);
    expect(
      canvasEnv.getPixel(replayCanvas.getActiveLayer().canvas, 35, 35),
    ).toEqual([17, 34, 51, 255]);
  });
});
