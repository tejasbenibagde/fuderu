import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Canvas } from "../src/Canvas";
import {
  installCanvas2DMock,
  type Canvas2DMockEnvironment,
} from "./helpers/mockCanvas2D";

describe("Electron / Exact-Dimensions Stroke, Undo, Redo & Clear Regression", () => {
  let canvasEnv: Canvas2DMockEnvironment;
  let rafQueue: FrameRequestCallback[];

  beforeEach(() => {
    canvasEnv = installCanvas2DMock();
    rafQueue = [];
    document.body.replaceChildren();

    vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
  });

  afterEach(() => {
    canvasEnv.restore();
    vi.restoreAllMocks();
  });

  const flushRaf = () => {
    let guard = 0;
    while (rafQueue.length > 0 && guard < 20) {
      const cb = rafQueue.shift()!;
      cb(performance.now());
      guard++;
    }
  };

  it("draws, undoes, redoes, erases, and clears across all quadrants without clipping", () => {
    const width = 200;
    const height = 160;
    const canvasEl = document.createElement("canvas");
    canvasEl.width = width;
    canvasEl.height = height;
    document.body.appendChild(canvasEl);

    vi.spyOn(canvasEl, "getBoundingClientRect").mockReturnValue({
      width,
      height,
      top: 0,
      left: 0,
      right: width,
      bottom: height,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    const painter = new Canvas({
      canvas: canvasEl,
      document: { width, height },
      pressureSimulation: true,
      brush: {
        size: 12,
        color: "#121826",
        opacity: 1,
        flow: 1,
        spacing: 0.15,
        stabilizer: 0.2,
      },
    });

    const drawStroke = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      flushAfter = true,
    ) => {
      canvasEl.dispatchEvent(
        new PointerEvent("pointerdown", {
          clientX: x0,
          clientY: y0,
          pointerType: "mouse",
          pointerId: 1,
        }),
      );
      canvasEl.dispatchEvent(
        new PointerEvent("pointermove", {
          clientX: (x0 + x1) / 2,
          clientY: (y0 + y1) / 2,
          pointerType: "mouse",
          pointerId: 1,
        }),
      );
      canvasEl.dispatchEvent(
        new PointerEvent("pointermove", {
          clientX: x1,
          clientY: y1,
          pointerType: "mouse",
          pointerId: 1,
        }),
      );
      window.dispatchEvent(
        new PointerEvent("pointerup", {
          clientX: x1,
          clientY: y1,
          pointerId: 1,
        }),
      );
      if (flushAfter) flushRaf();
    };

    // Draw in top-left and bottom-right quadrants
    drawStroke(20, 20, 60, 20, true);
    const afterStroke1 = canvasEnv.countNonTransparentPixels(canvasEl);
    expect(afterStroke1).toBeGreaterThan(0);

    // Deliberately do NOT flush rAF before undo — Canvas must flush synchronously
    drawStroke(120, 120, 170, 120, false);
    painter.undo();
    expect(canvasEnv.countNonTransparentPixels(canvasEl)).toBe(afterStroke1);

    // Redo restores the full bottom-right stroke
    painter.redo();
    expect(canvasEnv.countNonTransparentPixels(canvasEl)).toBeGreaterThan(
      afterStroke1,
    );

    // Erase across the top-left stroke (simulated pressure lowers flow, so check clear reduction)
    const alphaBeforeErase = canvasEnv.getPixel(canvasEl, 35, 20)[3];
    painter.setEraser(true);
    expect(painter.brush.config.eraser).toBe(true);
    drawStroke(20, 20, 60, 20, true);
    expect(canvasEnv.getPixel(canvasEl, 35, 20)[3]).toBeLessThan(
      alphaBeforeErase,
    );

    // Draw another stroke without flushing rAF, then clear immediately
    painter.setEraser(false);
    drawStroke(10, 140, 190, 140, false);
    painter.clear();

    // Every single pixel across the entire canvas must be cleared
    expect(canvasEnv.countNonTransparentPixels(canvasEl)).toBe(0);

    // Drawing anywhere on the canvas after clear still works cleanly
    drawStroke(160, 30, 185, 30, true);
    expect(canvasEnv.countNonTransparentPixels(canvasEl)).toBeGreaterThan(0);

    painter.destroy();
  }, 15000);

  it("commits single-tap strokes and preserves undo history accurately", () => {
    const canvasEl = document.createElement("canvas");
    document.body.appendChild(canvasEl);

    vi.spyOn(canvasEl, "getBoundingClientRect").mockReturnValue({
      width: 120,
      height: 120,
      top: 0,
      left: 0,
      right: 120,
      bottom: 120,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    const painter = new Canvas({
      canvas: canvasEl,
      document: { width: 120, height: 120 },
      brush: { size: 14, color: "#ff0000", stabilizer: 0.2 },
    });

    canvasEl.dispatchEvent(
      new PointerEvent("pointerdown", {
        clientX: 60,
        clientY: 60,
        pointerId: 1,
      }),
    );
    window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1 }));
    flushRaf();

    expect(canvasEnv.getPixel(canvasEl, 60, 60)[3]).toBeGreaterThan(0);
    expect(painter.history.canUndo()).toBe(true);

    painter.undo();
    expect(canvasEnv.countNonTransparentPixels(canvasEl)).toBe(0);

    painter.redo();
    expect(canvasEnv.getPixel(canvasEl, 60, 60)[3]).toBeGreaterThan(0);

    painter.destroy();
  });
});
