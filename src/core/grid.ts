/**
 * Square Slitherlink grid topology.
 *
 * Cells:    w * h, indexed r * w + c.
 * Vertices: (w + 1) * (h + 1), indexed r * (w + 1) + c.
 * Edges:    horizontal edges first ((h + 1) * w, indexed r * w + c),
 *           then vertical edges (h * (w + 1), offset + r * (w + 1) + c).
 */
export class Grid {
  readonly w: number;
  readonly h: number;
  readonly numCells: number;
  readonly numVertices: number;
  readonly numEdges: number;
  /** Number of horizontal edges; vertical edge ids start here. */
  readonly hCount: number;

  /** 4 edges per cell: top, right, bottom, left. */
  readonly cellEdges: Int32Array;
  /** 2 cells per edge (-1 = outside the grid). */
  readonly edgeCells: Int32Array;
  /** 2 vertices per edge. */
  readonly edgeVerts: Int32Array;
  /** 4 edges per vertex: up, right, down, left (-1 = none). */
  readonly vertEdges: Int32Array;

  constructor(w: number, h: number) {
    if (w < 1 || h < 1) throw new Error('Grid must be at least 1x1');
    this.w = w;
    this.h = h;
    this.numCells = w * h;
    this.numVertices = (w + 1) * (h + 1);
    this.hCount = (h + 1) * w;
    this.numEdges = this.hCount + h * (w + 1);

    this.cellEdges = new Int32Array(this.numCells * 4);
    this.edgeCells = new Int32Array(this.numEdges * 2).fill(-1);
    this.edgeVerts = new Int32Array(this.numEdges * 2);
    this.vertEdges = new Int32Array(this.numVertices * 4).fill(-1);

    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const cell = r * w + c;
        this.cellEdges[cell * 4] = this.hEdge(r, c);
        this.cellEdges[cell * 4 + 1] = this.vEdge(r, c + 1);
        this.cellEdges[cell * 4 + 2] = this.hEdge(r + 1, c);
        this.cellEdges[cell * 4 + 3] = this.vEdge(r, c);
      }
    }

    for (let r = 0; r <= h; r++) {
      for (let c = 0; c < w; c++) {
        const e = this.hEdge(r, c);
        this.edgeCells[e * 2] = r > 0 ? (r - 1) * w + c : -1;
        this.edgeCells[e * 2 + 1] = r < h ? r * w + c : -1;
        this.edgeVerts[e * 2] = this.vertex(r, c);
        this.edgeVerts[e * 2 + 1] = this.vertex(r, c + 1);
      }
    }
    for (let r = 0; r < h; r++) {
      for (let c = 0; c <= w; c++) {
        const e = this.vEdge(r, c);
        this.edgeCells[e * 2] = c > 0 ? r * w + c - 1 : -1;
        this.edgeCells[e * 2 + 1] = c < w ? r * w + c : -1;
        this.edgeVerts[e * 2] = this.vertex(r, c);
        this.edgeVerts[e * 2 + 1] = this.vertex(r + 1, c);
      }
    }

    for (let r = 0; r <= h; r++) {
      for (let c = 0; c <= w; c++) {
        const v = this.vertex(r, c);
        if (r > 0) this.vertEdges[v * 4] = this.vEdge(r - 1, c);
        if (c < w) this.vertEdges[v * 4 + 1] = this.hEdge(r, c);
        if (r < h) this.vertEdges[v * 4 + 2] = this.vEdge(r, c);
        if (c > 0) this.vertEdges[v * 4 + 3] = this.hEdge(r, c - 1);
      }
    }
  }

  hEdge(r: number, c: number): number {
    return r * this.w + c;
  }

  vEdge(r: number, c: number): number {
    return this.hCount + r * (this.w + 1) + c;
  }

  vertex(r: number, c: number): number {
    return r * (this.w + 1) + c;
  }

  isHorizontal(e: number): boolean {
    return e < this.hCount;
  }

  /** The vertex at the other end of edge e. */
  otherVertex(e: number, v: number): number {
    const a = this.edgeVerts[e * 2];
    return a === v ? this.edgeVerts[e * 2 + 1] : a;
  }
}
