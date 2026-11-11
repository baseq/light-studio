import type { Patch } from 'immer';

export const HISTORY_LIMIT = 200;

type Entry = { patches: Patch[]; inverse: Patch[] };

/** Undo/redo stack of Immer patches. Inside a gesture, records merge into one entry. */
export class PatchHistory {
  private undoStack: Entry[] = [];
  private redoStack: Entry[] = [];
  private open: Entry | null = null;
  private inGesture = false;

  record(patches: Patch[], inverse: Patch[]): void {
    if (patches.length === 0 && inverse.length === 0) return;
    this.redoStack = [];
    if (this.inGesture) {
      if (this.open) {
        this.open.patches.push(...patches);
        // Undoing must run the newest inverse first.
        this.open.inverse = [...inverse, ...this.open.inverse];
      } else {
        this.open = { patches: [...patches], inverse: [...inverse] };
      }
      return;
    }
    this.push({ patches, inverse });
  }

  beginGesture(): void {
    this.inGesture = true;
  }

  endGesture(): void {
    this.inGesture = false;
    if (this.open) {
      const entry = this.open;
      this.open = null;
      this.push(entry);
    }
  }

  undo(): Patch[] | null {
    this.endGesture();
    const entry = this.undoStack.pop();
    if (!entry) return null;
    this.redoStack.push(entry);
    return entry.inverse;
  }

  redo(): Patch[] | null {
    this.endGesture();
    const entry = this.redoStack.pop();
    if (!entry) return null;
    this.undoStack.push(entry);
    return entry.patches;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0 || this.open !== null;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.open = null;
    this.inGesture = false;
  }

  private push(entry: Entry): void {
    this.undoStack.push(entry);
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
  }
}
