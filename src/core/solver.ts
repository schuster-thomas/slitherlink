import { Grid } from './grid';

export const UNKNOWN = 0;
export const LINE = 1;
export const CROSS = 2;
export type EdgeState = typeof UNKNOWN | typeof LINE | typeof CROSS;

/** Result of a propagation run. */
export const OK = 1;
export const CONTRADICTION = 0;
export const ABORTED = 2;
type PropResult = typeof OK | typeof CONTRADICTION | typeof ABORTED;

// Trail entry kinds (each entry is three numbers: kind, index, old value).
const T_EDGE = 0;
const T_END = 1;
const T_LEN = 2;
const T_TOTAL = 3;
const T_CLOSED = 4;

/**
 * Deduction strength used by {@link Solver.logicSolve}.
 * - `trials`: try each unknown edge both ways; a contradiction fixes the other value.
 * - `common`: additionally, edges that end up equal in both branches are fixed.
 * - `trialLimit`: a trial is abandoned after this many edge assignments
 *   (keeps "easy" deductions short and local).
 */
export interface LogicLevel {
  trials: boolean;
  common: boolean;
  trialLimit: number;
}

/**
 * Constraint-propagation solver with an undo trail.
 *
 * Rules applied by {@link propagate}:
 * - Cell: the number of lines around a clue equals the clue.
 * - Vertex: every vertex has 0 or 2 lines.
 * - Loop: lines form path segments; closing a segment is only allowed if it
 *   then contains every line (one single loop), otherwise the edge is crossed.
 */
export class Solver {
  readonly grid: Grid;
  readonly clues: Int8Array;
  readonly edges: Uint8Array;
  totalLines = 0;
  closed = false;
  /** Number of decided (non-unknown) edges. */
  assigned = 0;

  /** For a path endpoint: the vertex at the other end of its segment (itself if isolated). */
  private readonly end: Int32Array;
  /** For a path endpoint: number of lines in its segment. */
  private readonly len: Int32Array;
  private readonly trail: number[] = [];
  private readonly queue: number[] = [];
  private readonly queued: Uint8Array;

  constructor(grid: Grid, clues: ArrayLike<number>) {
    this.grid = grid;
    this.clues = Int8Array.from(clues);
    this.edges = new Uint8Array(grid.numEdges);
    this.end = new Int32Array(grid.numVertices);
    for (let v = 0; v < grid.numVertices; v++) this.end[v] = v;
    this.len = new Int32Array(grid.numVertices);
    this.queued = new Uint8Array(grid.numCells + grid.numVertices);
    this.enqueueAll();
  }

  /** Queue every clue cell and vertex for (re)checking. */
  enqueueAll(): void {
    const g = this.grid;
    for (let c = 0; c < g.numCells; c++) if (this.clues[c] >= 0) this.enqueue(c);
    for (let v = 0; v < g.numVertices; v++) this.enqueue(g.numCells + v);
  }

  // ---------------------------------------------------------------- trail

  mark(): number {
    return this.trail.length;
  }

  undo(mark: number): void {
    const t = this.trail;
    while (t.length > mark) {
      const old = t.pop()!;
      const idx = t.pop()!;
      const kind = t.pop()!;
      switch (kind) {
        case T_EDGE:
          this.edges[idx] = old;
          this.assigned--;
          break;
        case T_END:
          this.end[idx] = old;
          break;
        case T_LEN:
          this.len[idx] = old;
          break;
        case T_TOTAL:
          this.totalLines = old;
          break;
        case T_CLOSED:
          this.closed = old === 1;
          break;
      }
    }
    this.clearQueue();
  }

  private setEnd(v: number, val: number): void {
    this.trail.push(T_END, v, this.end[v]);
    this.end[v] = val;
  }

  private setLen(v: number, val: number): void {
    this.trail.push(T_LEN, v, this.len[v]);
    this.len[v] = val;
  }

  // ---------------------------------------------------------------- queue

  private enqueue(item: number): void {
    if (!this.queued[item]) {
      this.queued[item] = 1;
      this.queue.push(item);
    }
  }

  private clearQueue(): void {
    for (const item of this.queue) this.queued[item] = 0;
    this.queue.length = 0;
  }

  // ---------------------------------------------------------------- core

  /** Assign an edge. Returns false on an immediate contradiction. */
  setEdge(e: number, val: EdgeState): boolean {
    const cur = this.edges[e];
    if (cur === val) return true;
    if (cur !== UNKNOWN || val === UNKNOWN) return false;
    const g = this.grid;

    if (val === LINE) {
      if (this.closed) return false;
      const a = g.edgeVerts[e * 2];
      const b = g.edgeVerts[e * 2 + 1];
      if (this.degree(a) >= 2 || this.degree(b) >= 2) return false;
      const ea = this.end[a];
      const eb = this.end[b];
      this.trail.push(T_EDGE, e, UNKNOWN);
      this.edges[e] = LINE;
      this.assigned++;
      this.trail.push(T_TOTAL, 0, this.totalLines);
      this.totalLines++;
      if (ea === b) {
        // Closing a segment into a loop: it must contain every line.
        if (this.len[a] + 1 !== this.totalLines) return false;
        this.trail.push(T_CLOSED, 0, 0);
        this.closed = true;
        for (let f = 0; f < g.numEdges; f++) {
          if (this.edges[f] === UNKNOWN) this.setEdge(f, CROSS);
        }
      } else {
        const newLen = this.len[a] + this.len[b] + 1;
        this.setEnd(ea, eb);
        this.setEnd(eb, ea);
        this.setLen(ea, newLen);
        this.setLen(eb, newLen);
        this.enqueue(g.numCells + ea);
        this.enqueue(g.numCells + eb);
      }
    } else {
      this.trail.push(T_EDGE, e, UNKNOWN);
      this.edges[e] = CROSS;
      this.assigned++;
    }

    const c0 = g.edgeCells[e * 2];
    const c1 = g.edgeCells[e * 2 + 1];
    if (c0 >= 0 && this.clues[c0] >= 0) this.enqueue(c0);
    if (c1 >= 0 && this.clues[c1] >= 0) this.enqueue(c1);
    this.enqueue(g.numCells + g.edgeVerts[e * 2]);
    this.enqueue(g.numCells + g.edgeVerts[e * 2 + 1]);
    return true;
  }

  degree(v: number): number {
    const g = this.grid;
    const ve = g.vertEdgeList;
    let d = 0;
    for (let i = g.vertStart[v]; i < g.vertStart[v + 1]; i++) {
      if (this.edges[ve[i]] === LINE) d++;
    }
    return d;
  }

  /**
   * Apply rules until nothing changes.
   * Stops with ABORTED once more than `limit` edges are assigned in total.
   */
  propagate(limit = Infinity): PropResult {
    const g = this.grid;
    const nc = g.numCells;
    const q = this.queue;
    while (q.length > 0) {
      if (this.assigned > limit) {
        this.clearQueue();
        return ABORTED;
      }
      const item = q.pop()!;
      this.queued[item] = 0;
      const ok = item < nc ? this.applyCell(item) : this.applyVertex(item - nc);
      if (!ok) {
        this.clearQueue();
        return CONTRADICTION;
      }
    }
    return OK;
  }

  private applyCell(cell: number): boolean {
    const k = this.clues[cell];
    if (k < 0) return true;
    const g = this.grid;
    const ce = g.cellEdgeList;
    const from = g.cellStart[cell];
    const to = g.cellStart[cell + 1];
    let lines = 0;
    let unknown = 0;
    for (let i = from; i < to; i++) {
      const s = this.edges[ce[i]];
      if (s === LINE) lines++;
      else if (s === UNKNOWN) unknown++;
    }
    if (lines > k || lines + unknown < k) return false;
    if (unknown === 0) return true;
    const fill = lines === k ? CROSS : lines + unknown === k ? LINE : UNKNOWN;
    if (fill === UNKNOWN) return true;
    for (let i = from; i < to; i++) {
      const e = ce[i];
      if (this.edges[e] === UNKNOWN && !this.setEdge(e, fill)) return false;
    }
    return true;
  }

  private applyVertex(v: number): boolean {
    const g = this.grid;
    const ve = g.vertEdgeList;
    const from = g.vertStart[v];
    const to = g.vertStart[v + 1];
    let lines = 0;
    let unknown = 0;
    let lastUnknown = -1;
    for (let i = from; i < to; i++) {
      const e = ve[i];
      const s = this.edges[e];
      if (s === LINE) lines++;
      else if (s === UNKNOWN) {
        unknown++;
        lastUnknown = e;
      }
    }
    if (lines > 2) return false;
    if (unknown === 0) return lines !== 1;
    if (lines === 2 || (lines === 0 && unknown === 1)) {
      for (let i = from; i < to; i++) {
        const e = ve[i];
        if (this.edges[e] === UNKNOWN && !this.setEdge(e, CROSS)) return false;
      }
      return true;
    }
    if (lines === 1) {
      if (unknown === 1) return this.setEdge(lastUnknown, LINE);
      // Avoid closing a loop that would leave other lines outside it.
      const other = this.end[v];
      if (this.totalLines > this.len[v]) {
        for (let i = from; i < to; i++) {
          const e = ve[i];
          if (this.edges[e] === UNKNOWN && g.otherVertex(e, v) === other) {
            if (!this.setEdge(e, CROSS)) return false;
          }
        }
      }
    }
    return true;
  }

  isSolved(): boolean {
    return this.closed && this.queue.length === 0;
  }

  // ---------------------------------------------------------------- search

  /**
   * Count solutions (stopping at `limit`) by propagation + backtracking.
   * The state is restored afterwards. The first solution found is stored in `firstSolution`.
   */
  countSolutions(
    limit = 2,
    maxNodes = Infinity,
    nodeLogic?: LogicLevel,
  ): { count: number; firstSolution: Uint8Array | null; aborted: boolean } {
    const start = this.mark();
    let first: Uint8Array | null = null;
    let nodes = 0;
    let aborted = false;
    const rec = (budget: number): number => {
      if (++nodes > maxNodes) {
        aborted = true;
        return budget; // stop everything
      }
      if (this.propagate() !== OK) return 0;
      // Sound deductions at every node keep the search tree small.
      if (nodeLogic && !this.closed && !this.deduce(nodeLogic)) return 0;
      if (this.closed) {
        if (!first) first = this.edges.slice();
        return 1;
      }
      const e = this.pickBranchEdge();
      if (e < 0) return 0; // everything decided but no loop
      let count = 0;
      for (const val of [LINE, CROSS] as const) {
        const m = this.mark();
        if (this.setEdge(e, val)) count += rec(budget - count);
        this.undo(m);
        if (count >= budget) break;
      }
      return count;
    };
    this.enqueueAll();
    const count = rec(limit);
    this.undo(start);
    return { count: aborted ? -1 : count, firstSolution: first, aborted };
  }

  /** Prefer extending an open path; otherwise an edge of the most constrained clue. */
  private pickBranchEdge(): number {
    const g = this.grid;
    const ve = g.vertEdgeList;
    for (let v = 0; v < g.numVertices; v++) {
      if (this.degree(v) !== 1) continue;
      for (let i = g.vertStart[v]; i < g.vertStart[v + 1]; i++) {
        const e = ve[i];
        if (this.edges[e] === UNKNOWN) return e;
      }
    }
    let best = -1;
    let bestScore = -1;
    const ce = g.cellEdgeList;
    const top = g.maxCellEdges - 1;
    for (let c = 0; c < g.numCells; c++) {
      const k = this.clues[c];
      if (k <= 0) continue;
      for (let i = g.cellStart[c]; i < g.cellStart[c + 1]; i++) {
        const e = ce[i];
        if (this.edges[e] === UNKNOWN && k > bestScore) {
          best = e;
          bestScore = k;
          break;
        }
      }
      if (bestScore >= top) break;
    }
    if (best >= 0) return best;
    for (let e = 0; e < g.numEdges; e++) if (this.edges[e] === UNKNOWN) return e;
    return -1;
  }

  // ---------------------------------------------------------------- logic

  /**
   * Solve with human-style deductions only (no guessing beyond single trials).
   * Returns true if fully solved. The state is left as far as it got.
   */
  logicSolve(level: LogicLevel): boolean {
    this.enqueueAll();
    if (this.propagate() !== OK) return false;
    return this.deduce(level) && this.closed;
  }

  /**
   * Apply trial deductions until nothing changes (state must be propagated).
   * Returns false if the current state is contradictory.
   */
  deduce(level: LogicLevel): boolean {
    if (!level.trials) return true;
    const g = this.grid;
    const seen = new Uint8Array(g.numEdges);
    const fixes: number[] = [];

    let progress = true;
    while (progress && !this.closed) {
      progress = false;
      for (let e = 0; e < g.numEdges && !this.closed; e++) {
        if (this.edges[e] !== UNKNOWN) continue;

        const r1 = this.trial(e, LINE, level.trialLimit);
        if (r1 === CONTRADICTION) {
          if (!this.setEdge(e, CROSS) || this.propagate() !== OK) return false;
          progress = true;
          continue;
        }
        if (level.common && r1 === OK) this.snapshotTrial(e, LINE, seen, level.trialLimit);

        const r2 = this.trial(e, CROSS, level.trialLimit);
        if (r2 === CONTRADICTION) {
          seen.fill(0);
          if (!this.setEdge(e, LINE) || this.propagate() !== OK) return false;
          progress = true;
          continue;
        }

        if (level.common && r1 === OK && r2 === OK) {
          fixes.length = 0;
          const m = this.mark();
          const before = this.assigned;
          this.setEdge(e, CROSS);
          this.propagate(before + level.trialLimit);
          for (let f = 0; f < g.numEdges; f++) {
            if (seen[f] && seen[f] === this.edges[f] && f !== e) fixes.push(f, seen[f]);
          }
          this.undo(m);
          seen.fill(0);
          if (fixes.length > 0) {
            for (let i = 0; i < fixes.length; i += 2) {
              if (!this.setEdge(fixes[i], fixes[i + 1] as EdgeState)) return false;
            }
            if (this.propagate() !== OK) return false;
            progress = true;
          }
        } else if (level.common) {
          seen.fill(0);
        }
      }
    }
    return true;
  }

  /** Assume edge e = val, propagate (bounded), and roll back. */
  private trial(e: number, val: EdgeState, limit: number): PropResult {
    const m = this.mark();
    const before = this.assigned;
    let r: PropResult = CONTRADICTION;
    if (this.setEdge(e, val)) r = this.propagate(before + limit);
    this.undo(m);
    return r;
  }

  /** Record the edges newly decided by assuming e = val into `seen`. */
  private snapshotTrial(e: number, val: EdgeState, seen: Uint8Array, limit: number): void {
    const m = this.mark();
    const before = this.assigned;
    this.setEdge(e, val);
    this.propagate(before + limit);
    const t = this.trail;
    for (let i = m; i < t.length; i += 3) {
      if (t[i] === T_EDGE) seen[t[i + 1]] = this.edges[t[i + 1]];
    }
    this.undo(m);
  }
}
