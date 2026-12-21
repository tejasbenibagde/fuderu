import type { LayerId } from "./layers";

export interface HistoryEntrySummary {
  id: string;
  type: string;
  description: string;
  timestamp: number;
  layerId?: LayerId;
  bounds?: { x: number; y: number; width: number; height: number };
}

export interface HistoryEntry {
  id?: string;
  type?: string;
  description?: string;
  timestamp?: number;
  undo(): void;
  redo(): void;
  getSummary?(): HistoryEntrySummary;
}

export interface PushPatchOptions {
  layerId?: LayerId;
  beforeData: ImageData;
  afterData: ImageData;
  x?: number;
  y?: number;
  description?: string;
}

export interface HistoryManagerOptions {
  /** Time window (ms) within which consecutive strokes on the same layer coalesce (0 disables coalescing). */
  coalesceWindowMs?: number;
  /** Maximum number of consecutive strokes merged into a single coalesced history entry. */
  maxCoalescedStrokes?: number;
}
