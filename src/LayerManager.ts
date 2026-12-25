// src/LayerManager.ts

import { Layer } from "./Layer";
import type { BlendMode, LayerId, LayerSnapshot } from "./types/layers";

export interface CreateLayerOptions {
  id?: LayerId;
  name?: string;
  visible?: boolean;
  opacity?: number;
  blendMode?: BlendMode;
  alphaLock?: boolean;
  locked?: boolean;
}

export interface UpdateLayerOptions {
  name?: string;
  visible?: boolean;
  opacity?: number;
  blendMode?: BlendMode;
  alphaLock?: boolean;
  locked?: boolean;
}

export interface LayerManagerOptions {
  willReadFrequently?: boolean;
}

export class LayerManager {
  private layers: Layer[] = [];
  private activeLayerId: LayerId | null = null;
  private width: number;
  private height: number;
  private initialLayerId: LayerId;
  private willReadFrequently?: boolean;
  private cachedSnapshots: readonly LayerSnapshot[] | null = null;

  public invalidateSnapshotCache = (): void => {
    this.cachedSnapshots = null;
  };

  public getLayerSnapshots(): readonly LayerSnapshot[] {
    if (this.cachedSnapshots === null) {
      this.cachedSnapshots = Object.freeze(
        this.layers.map((l) => l.toSnapshot()),
      );
    }
    return this.cachedSnapshots;
  }

  public getSnapshots(): readonly LayerSnapshot[] {
    return this.getLayerSnapshots();
  }

  constructor(width: number, height: number, options?: LayerManagerOptions) {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.willReadFrequently = options?.willReadFrequently;

    const baseLayer = new Layer({
      name: "Background",
      width: this.width,
      height: this.height,
      willReadFrequently: this.willReadFrequently,
    });

    this.layers.push(baseLayer);
    this.activeLayerId = baseLayer.id;
    this.initialLayerId = baseLayer.id;
  }

  getAll(): readonly Layer[] {
    return this.layers;
  }

  getActive(): Layer {
    const layer = this.layers.find((l) => l.id === this.activeLayerId);

    if (!layer) {
      throw new Error("No active layer");
    }

    return layer;
  }

  getActiveId(): LayerId | null {
    return this.activeLayerId;
  }

  setActive(layerId: LayerId): void {
    this.getById(layerId);
    this.activeLayerId = layerId;
  }

  createLayer(options: CreateLayerOptions | string = {}): Layer {
    const layerOptions =
      typeof options === "string" ? { name: options } : options;

    const layer = new Layer({
      id: layerOptions.id,
      name: layerOptions.name ?? "Layer",
      width: this.width,
      height: this.height,
      visible: layerOptions.visible,
      opacity: layerOptions.opacity,
      blendMode: layerOptions.blendMode,
      alphaLock: layerOptions.alphaLock,
      locked: layerOptions.locked,
      willReadFrequently: this.willReadFrequently,
    });

    this.layers.push(layer);
    this.activeLayerId = layer.id;
    this.invalidateSnapshotCache();

    return layer;
  }

  deleteLayer(layerId: LayerId): void {
    if (this.layers.length === 1) {
      throw new Error("Cannot delete the last layer");
    }

    const layerIndex = this.layers.findIndex((layer) => layer.id === layerId);

    if (layerIndex === -1) {
      throw new Error("Layer not found");
    }

    if (this.layers[layerIndex].locked) {
      throw new Error("Cannot delete locked layer");
    }

    this.layers.splice(layerIndex, 1);
    this.invalidateSnapshotCache();

    if (this.activeLayerId === layerId) {
      const fallbackIndex = Math.min(layerIndex, this.layers.length - 1);
      this.activeLayerId = this.layers[fallbackIndex].id;
    }
  }

  addLayerAt(layer: Layer, index: number): void {
    const boundedIndex = Math.min(Math.max(index, 0), this.layers.length);
    this.layers.splice(boundedIndex, 0, layer);
    this.invalidateSnapshotCache();
  }

  removeLayerOnly(layerId: LayerId): void {
    const layerIndex = this.layers.findIndex((layer) => layer.id === layerId);
    if (layerIndex !== -1) {
      this.layers.splice(layerIndex, 1);
      this.invalidateSnapshotCache();
      if (this.activeLayerId === layerId && this.layers.length > 0) {
        this.activeLayerId = this.layers[0].id;
      }
    }
  }

  duplicateLayer(layerId: LayerId): Layer {
    const source = this.layers.find((l) => l.id === layerId);

    if (!source) {
      throw new Error("Layer not found");
    }

    const duplicate = new Layer({
      name: `${source.name} Copy`,
      width: source.canvas.width,
      height: source.canvas.height,
      willReadFrequently: this.willReadFrequently ?? source.willReadFrequently,
    });

    duplicate.ctx.drawImage(source.canvas, 0, 0);

    duplicate.opacity = source.opacity;
    duplicate.visible = source.visible;
    duplicate.blendMode = source.blendMode;
    duplicate.alphaLock = source.alphaLock;
    duplicate.locked = source.locked;

    const sourceIndex = this.layers.indexOf(source);
    this.layers.splice(sourceIndex + 1, 0, duplicate);
    this.activeLayerId = duplicate.id;
    this.invalidateSnapshotCache();

    return duplicate;
  }

  moveLayer(layerId: LayerId, targetIndex: number): void {
    const currentIndex = this.layers.findIndex((l) => l.id === layerId);

    if (currentIndex === -1) {
      throw new Error("Layer not found");
    }

    const boundedTargetIndex = Math.min(
      Math.max(targetIndex, 0),
      this.layers.length - 1,
    );

    const [layer] = this.layers.splice(currentIndex, 1);

    this.layers.splice(boundedTargetIndex, 0, layer);
    this.invalidateSnapshotCache();
  }

  reorderLayers(ids: LayerId[]): void {
    const currentLayers = [...this.layers];
    const map = new Map(currentLayers.map((l) => [l.id, l]));
    const newLayers: Layer[] = [];
    for (const id of ids) {
      const layer = map.get(id);
      if (layer) {
        newLayers.push(layer);
        map.delete(id);
      }
    }
    for (const layer of map.values()) {
      newLayers.push(layer);
    }
    if (newLayers.length > 0) {
      this.layers = newLayers;
      this.invalidateSnapshotCache();
    }
  }

  updateLayer(layerId: LayerId, options: UpdateLayerOptions): Layer {
    const layer = this.getById(layerId);

    if (options.name !== undefined) layer.name = options.name;
    if (options.visible !== undefined) layer.visible = options.visible;
    if (options.opacity !== undefined) layer.setOpacity(options.opacity);
    if (options.blendMode !== undefined) layer.blendMode = options.blendMode;
    if (options.alphaLock !== undefined) layer.alphaLock = options.alphaLock;
    if (options.locked !== undefined) layer.locked = options.locked;

    this.invalidateSnapshotCache();
    return layer;
  }

  getById(layerId: LayerId): Layer {
    const layer = this.layers.find((l) => l.id === layerId);

    if (!layer) {
      throw new Error(`Layer ${layerId} not found`);
    }

    return layer;
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    for (const layer of this.layers) {
      layer.resize(this.width, this.height);
    }
    this.invalidateSnapshotCache();
  }

  clear(): void {
    for (const layer of this.layers) {
      layer.clear();
    }
  }

  clearActiveLayer(): void {
    this.getActive().clear();
  }

  replaceAllLayers(layers: Layer[], activeLayerId?: LayerId): void {
    if (layers.length === 0) {
      throw new Error("Cannot replace with empty layers array");
    }
    this.layers = layers;
    const targetActive =
      activeLayerId && layers.some((l) => l.id === activeLayerId)
        ? activeLayerId
        : layers[0].id;
    this.activeLayerId = targetActive;
    this.invalidateSnapshotCache();
  }

  /**
   * Resets layers back to a single fresh background layer at current dimensions.
   * Reuses the original base layer ID if available to preserve recorded action log references.
   */
  resetToSingleLayer(preservedId?: LayerId): Layer {
    const targetId =
      preservedId ?? this.initialLayerId ?? this.layers[0]?.id ?? undefined;

    const existingBase =
      this.layers.find((l) => l.id === targetId) ?? this.layers[0];
    if (existingBase) {
      existingBase.clear();
      existingBase.name = "Background";
      existingBase.visible = true;
      existingBase.setOpacity(1);
      existingBase.blendMode = "source-over";
      existingBase.alphaLock = false;
      existingBase.locked = false;
      if (targetId && existingBase.id !== targetId) {
        (existingBase as { id: LayerId }).id = targetId;
      }
      this.layers = [existingBase];
      this.activeLayerId = existingBase.id;
      this.invalidateSnapshotCache();
      return existingBase;
    }

    const baseLayer = new Layer({
      id: targetId,
      name: "Background",
      width: this.width,
      height: this.height,
      willReadFrequently: this.willReadFrequently,
    });
    this.layers = [baseLayer];
    this.activeLayerId = baseLayer.id;
    this.invalidateSnapshotCache();
    return baseLayer;
  }

  /**
   * Creates an exact deep clone of a layer including its ID, metadata, and pixel buffer.
   */
  static cloneLayer(source: Layer): Layer {
    const clone = new Layer({
      id: source.id,
      name: source.name,
      width: source.canvas.width,
      height: source.canvas.height,
      visible: source.visible,
      opacity: source.opacity,
      blendMode: source.blendMode,
      alphaLock: source.alphaLock,
      locked: source.locked,
      willReadFrequently: source.willReadFrequently,
    });
    clone.ctx.drawImage(source.canvas, 0, 0);
    return clone;
  }

  /**
   * Merges the specified layer (or active layer) down into the layer immediately beneath it,
   * honoring the upper layer's opacity and blend mode when visible.
   */
  mergeDown(layerId?: LayerId): Layer {
    const targetId = layerId ?? this.activeLayerId;
    const upperIndex = this.layers.findIndex((l) => l.id === targetId);

    if (upperIndex === -1) {
      throw new Error("Layer not found");
    }
    if (upperIndex === 0) {
      throw new Error("Cannot merge down the bottom layer");
    }

    const upper = this.layers[upperIndex];
    const lower = this.layers[upperIndex - 1];

    if (upper.locked || lower.locked) {
      throw new Error("Cannot merge locked layers");
    }

    if (upper.visible) {
      lower.ctx.save();
      lower.ctx.globalAlpha = upper.opacity;
      lower.ctx.globalCompositeOperation = upper.blendMode;
      lower.ctx.drawImage(upper.canvas, 0, 0);
      lower.ctx.restore();
    }

    this.layers.splice(upperIndex, 1);
    this.activeLayerId = lower.id;
    this.invalidateSnapshotCache();
    return lower;
  }

  /**
   * Merges all visible layers into the bottom-most visible layer while preserving
   * hidden layers in their original stack positions.
   */
  mergeVisible(): Layer {
    const visibleEntries = this.layers
      .map((layer, index) => ({ layer, index }))
      .filter((entry) => entry.layer.visible);

    if (visibleEntries.length === 0) {
      throw new Error("No visible layers to merge");
    }

    if (visibleEntries.length === 1) {
      return visibleEntries[0].layer;
    }

    if (visibleEntries.some((entry) => entry.layer.locked)) {
      throw new Error("Cannot merge locked layers");
    }

    const composited = document.createElement("canvas");
    composited.width = this.width;
    composited.height = this.height;
    const cCtx = composited.getContext("2d");
    if (!cCtx) {
      throw new Error("Could not create 2D context to merge visible layers");
    }

    for (const { layer } of visibleEntries) {
      cCtx.globalAlpha = layer.opacity;
      cCtx.globalCompositeOperation = layer.blendMode;
      cCtx.drawImage(layer.canvas, 0, 0);
    }
    cCtx.globalAlpha = 1;
    cCtx.globalCompositeOperation = "source-over";

    const target = visibleEntries[0].layer;
    target.ctx.clearRect(0, 0, target.canvas.width, target.canvas.height);
    target.ctx.drawImage(composited, 0, 0);
    target.setOpacity(1);
    target.blendMode = "source-over";
    target.alphaLock = false;
    target.visible = true;

    const mergedIds = new Set(
      visibleEntries.slice(1).map((entry) => entry.layer.id),
    );
    this.layers = this.layers.filter((l) => !mergedIds.has(l.id));
    this.activeLayerId = target.id;
    this.invalidateSnapshotCache();
    return target;
  }

  /**
   * Flattens all visible layers into a single "Background" layer, optionally filling
   * beneath them with a solid background color. Hidden layers are discarded.
   */
  flatten(backgroundColor?: string): Layer {
    if (this.layers.some((layer) => layer.locked)) {
      throw new Error("Cannot flatten document with locked layers");
    }

    const composited = document.createElement("canvas");
    composited.width = this.width;
    composited.height = this.height;
    const cCtx = composited.getContext("2d");
    if (!cCtx) {
      throw new Error("Could not create 2D context to flatten layers");
    }

    if (backgroundColor) {
      cCtx.fillStyle = backgroundColor;
      cCtx.fillRect(0, 0, this.width, this.height);
    }

    for (const layer of this.layers) {
      if (!layer.visible) continue;
      cCtx.globalAlpha = layer.opacity;
      cCtx.globalCompositeOperation = layer.blendMode;
      cCtx.drawImage(layer.canvas, 0, 0);
    }
    cCtx.globalAlpha = 1;
    cCtx.globalCompositeOperation = "source-over";

    const baseId = this.layers[0]?.id ?? this.initialLayerId;
    const flattened = new Layer({
      id: baseId,
      name: "Background",
      width: this.width,
      height: this.height,
      visible: true,
      opacity: 1,
      blendMode: "source-over",
      alphaLock: false,
      locked: false,
      willReadFrequently: this.willReadFrequently,
    });
    flattened.ctx.drawImage(composited, 0, 0);

    this.layers = [flattened];
    this.activeLayerId = flattened.id;
    this.invalidateSnapshotCache();
    return flattened;
  }
}
