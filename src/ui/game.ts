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

  /**
   * Unknown edges that can no longer be part of the loop given the current
   * marks (1 = impossible). Only uses the player's own marks, never the
   * solution:
   * - a clue cell already has as many lines as its number,
   * - a vertex already has two lines,
   * - a vertex without lines has only one edge left (dead end, propagated),
   * - the edge would close a loop that cannot be the final one.
   */
  impossibleEdges(): Uint8Array {
    const { grid, edges } = this;
    const clues = this.puzzle.clues;
    const out = new Uint8Array(edges.length);
    const open = (e: number) => e >= 0 && edges[e] === UNKNOWN && !out[e];

    // Satisfied clues.
    const cellLines = new Int32Array(grid.numCells);
    for (let cell = 0; cell < grid.numCells; cell++) {
      for (let i = 0; i < 4; i++) if (edges[grid.cellEdges[cell * 4 + i]] === LINE) cellLines[cell]++;
      if (clues[cell] >= 0 && cellLines[cell] >= clues[cell]) {
        for (let i = 0; i < 4; i++) {
          const e = grid.cellEdges[cell * 4 + i];
          if (edges[e] === UNKNOWN) out[e] = 1;
        }
      }
    }

    // Full vertices.
    const vertLines = new Int32Array(grid.numVertices);
    for (let v = 0; v < grid.numVertices; v++) {
      for (let i = 0; i < 4; i++) {
        const e = grid.vertEdges[v * 4 + i];
        if (e >= 0 && edges[e] === LINE) vertLines[v]++;
      }
      if (vertLines[v] >= 2) {
        for (let i = 0; i < 4; i++) {
          const e = grid.vertEdges[v * 4 + i];
          if (e >= 0 && edges[e] === UNKNOWN) out[e] = 1;
        }
      }
    }

    // Premature loops: closing a chain is only possible if that finishes the puzzle.
    const parent = new Int32Array(grid.numVertices);
    for (let v = 0; v < parent.length; v++) parent[v] = v;
    const find = (v: number): number => {
      while (parent[v] !== v) v = parent[v] = parent[parent[v]];
      return v;
    };
    const compLines = new Int32Array(grid.numVertices);
    let totalLines = 0;
    for (let e = 0; e < edges.length; e++) {
      if (edges[e] !== LINE) continue;
      totalLines++;
      const a = find(grid.edgeVerts[e * 2]);
      const b = find(grid.edgeVerts[e * 2 + 1]);
      if (a !== b) {
        parent[a] = b;
        compLines[b] += compLines[a];
      }
      compLines[b]++;
    }
    let unmetClues = 0;
    for (let cell = 0; cell < grid.numCells; cell++) {
      if (clues[cell] >= 0 && cellLines[cell] !== clues[cell]) unmetClues++;
    }
    for (let e = 0; e < edges.length; e++) {
      if (!open(e)) continue;
      const root = find(grid.edgeVerts[e * 2]);
      if (root !== find(grid.edgeVerts[e * 2 + 1])) continue;
      let ok = compLines[root] === totalLines;
      if (ok) {
        let unmet = unmetClues;
        for (let i = 0; i < 2; i++) {
          const cell = grid.edgeCells[e * 2 + i];
          if (cell < 0 || clues[cell] < 0) continue;
          const before = cellLines[cell] === clues[cell];
          const after = cellLines[cell] + 1 === clues[cell];
          unmet += Number(before) - Number(after);
        }
        ok = unmet === 0;
      }
      if (!ok) out[e] = 1;
    }

    // Dead ends: a vertex without lines needs two usable edges.
    const queue: number[] = [];
    for (let v = 0; v < grid.numVertices; v++) queue.push(v);
    while (queue.length > 0) {
      const v = queue.pop()!;
      if (vertLines[v] !== 0) continue;
      let count = 0;
      let last = -1;
      for (let i = 0; i < 4; i++) {
        const e = grid.vertEdges[v * 4 + i];
        if (open(e)) {
          count++;
          last = e;
        }
      }
      if (count === 1) {
        out[last] = 1;
        queue.push(grid.otherVertex(last, v));
      }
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
