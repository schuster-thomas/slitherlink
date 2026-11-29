import type { Puzzle } from '../core/generator';
import { isSolution } from '../core/generator';
import { Grid } from '../core/grid';
import { CROSS, LINE, UNKNOWN } from '../core/solver';

export interface Change {
  e: number;
  from: number;
  to: number;
}

export type ClueStatus = 'open' | 'done' | 'error';

/** Player state for one puzzle: edge marks, undo/redo, win detection. */
export class Game {
  readonly puzzle: Puzzle;
  readonly grid: Grid;
  readonly edges: Uint8Array;
  solved = false;
  revealed = false;
  private undoStack: Change[][] = [];
  private redoStack: Change[][] = [];
  private stroke: Change[] | null = null;
  private listeners: (() => void)[] = [];

  constructor(puzzle: Puzzle, saved?: string) {
    this.puzzle = puzzle;
    this.grid = new Grid(puzzle.w, puzzle.h);
    this.edges = new Uint8Array(this.grid.numEdges);
    if (saved && saved.length === this.edges.length) {
      for (let e = 0; e < saved.length; e++) this.edges[e] = Number(saved[e]) || 0;
    }
    this.solved = isSolution(puzzle, this.edges);
  }

  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }

  private emit(): void {
    this.solved = isSolution(this.puzzle, this.edges);
    for (const fn of this.listeners) fn();
  }

  serialize(): string {
    return Array.from(this.edges).join('');
  }

  // ---- strokes: one undo step per click or drag

  beginStroke(): void {
    this.stroke = [];
  }

  strokeSet(e: number, to: number): void {
    if (this.solved && !this.revealed) return;
    const from = this.edges[e];
    if (from === to) return;
    this.edges[e] = to;
    (this.stroke ??= []).push({ e, from, to });
    this.emit();
  }

  endStroke(): void {
    if (this.stroke && this.stroke.length > 0) {
      this.undoStack.push(this.stroke);
      this.redoStack = [];
    }
    this.stroke = null;
  }

  undo(): void {
    const batch = this.undoStack.pop();
    if (!batch) return;
    for (let i = batch.length - 1; i >= 0; i--) this.edges[batch[i].e] = batch[i].from;
    this.redoStack.push(batch);
    this.emit();
  }

  redo(): void {
    const batch = this.redoStack.pop();
    if (!batch) return;
    for (const c of batch) this.edges[c.e] = c.to;
    this.undoStack.push(batch);
    this.emit();
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Apply a full edge assignment as one undoable step. */
  private setAll(target: (e: number) => number): void {
    this.beginStroke();
    for (let e = 0; e < this.edges.length; e++) {
      const to = target(e);
      const from = this.edges[e];
      if (from !== to) {
        this.edges[e] = to;
        this.stroke!.push({ e, from, to });
      }
    }
    this.endStroke();
    this.emit();
  }

  clear(): void {
    this.setAll(() => UNKNOWN);
  }

  reveal(): void {
    this.revealed = true;
    this.setAll((e) => (this.puzzle.solution[e] ? LINE : CROSS));
  }

  /** Edges that contradict the solution. */
  mistakes(): number[] {
    const out: number[] = [];
    for (let e = 0; e < this.edges.length; e++) {
      const s = this.edges[e];
      const sol = this.puzzle.solution[e];
      if ((s === LINE && !sol) || (s === CROSS && sol)) out.push(e);
    }
    return out;
  }

  clueStatus(cell: number): ClueStatus {
    const k = this.puzzle.clues[cell];
    let lines = 0;
    let crosses = 0;
    for (let i = 0; i < 4; i++) {
      const s = this.edges[this.grid.cellEdges[cell * 4 + i]];
      if (s === LINE) lines++;
      else if (s === CROSS) crosses++;
    }
    if (lines > k || 4 - crosses < k) return 'error';
    return lines === k ? 'done' : 'open';
  }
}
