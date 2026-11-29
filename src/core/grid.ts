/**
 * Slitherlink grid topology for cells with 3, 4 or 5 sides.
 *
 * Every grid is a planar graph: cells (faces), edges and vertices, with
 * coordinates for drawing. Per-cell and per-vertex edge lists are stored
 * compactly (CSR): the edges of cell c are
 * `cellEdgeList[cellStart[c] .. cellStart[c + 1] - 1]`, likewise for vertices.
 *
 * - 4 (squares): w × h cells, indexed r * w + c. Vertices r * (w + 1) + c.
 *   Horizontal edges first ((h + 1) * w, indexed r * w + c), then vertical
 *   edges (offset + r * (w + 1) + c). Cell edges: top, right, bottom, left;
 *   vertex edges: up, right, down, left. (Kept stable for saved games.)
 * - 3 (triangles): h rows of w triangles, alternately pointing up and down.
 * - 5 (Cairo pentagons): one pentagon per inner edge of a square lattice
 *   whose squares hold short segments alternating horizontal/vertical.
 */
export type Sides = 3 | 4 | 5;
export const SIDES: Sides[] = [3, 4, 5];

export class Grid {
  readonly sides: Sides;
  /** Requested size (cells across / rows); the exact meaning depends on `sides`. */
  readonly w: number;
  readonly h: number;
  numCells = 0;
  numVertices = 0;
  numEdges = 0;

  cellStart!: Int32Array;
  cellEdgeList!: Int32Array;
  vertStart!: Int32Array;
  vertEdgeList!: Int32Array;
  /** 2 cells per edge (-1 = outside the grid). */
  edgeCells!: Int32Array;
  /** 2 vertices per edge. */
  edgeVerts!: Int32Array;
  /** Vertex coordinates (edge length about 1). */
  vx!: Float64Array;
  vy!: Float64Array;
  /** Cell centres (where the clue is drawn). */
  cx!: Float64Array;
  cy!: Float64Array;
  /** Size of the drawing (coordinates start at 0). */
  width = 0;
  height = 0;
  /** Largest number of sides of a cell / edges at a vertex. */
  maxCellEdges = 0;

  constructor(w: number, h: number, sides: Sides = 4) {
    if (w < 1 || h < 1) throw new Error('Grid must be at least 1x1');
    this.w = w;
    this.h = h;
    this.sides = sides;
    if (sides === 4) this.buildSquare();
    else this.buildFromPolygons(sides === 3 ? trianglePolygons(w, h) : cairoPolygons(w, h));
    this.finish();
  }

  // ---------------------------------------------------------------- access

  /** Number of edges of a cell. */
  cellSize(cell: number): number {
    return this.cellStart[cell + 1] - this.cellStart[cell];
  }

  cellEdges(cell: number): Int32Array {
    return this.cellEdgeList.subarray(this.cellStart[cell], this.cellStart[cell + 1]);
  }

  vertEdges(v: number): Int32Array {
    return this.vertEdgeList.subarray(this.vertStart[v], this.vertStart[v + 1]);
  }

  /** The vertex at the other end of edge e. */
  otherVertex(e: number, v: number): number {
    const a = this.edgeVerts[e * 2];
    return a === v ? this.edgeVerts[e * 2 + 1] : a;
  }

  /** The cell on the other side of edge e (-1 = outside). */
  otherCell(e: number, cell: number): number {
    const a = this.edgeCells[e * 2];
    return a === cell ? this.edgeCells[e * 2 + 1] : a;
  }

  /** Cells sharing an edge with the given cell. */
  neighbours(cell: number): number[] {
    const out: number[] = [];
    for (const e of this.cellEdges(cell)) {
      const nb = this.otherCell(e, cell);
      if (nb >= 0) out.push(nb);
    }
    return out;
  }

  /** Does the cell lie on the outer border? */
  isBorderCell(cell: number): boolean {
    for (const e of this.cellEdges(cell)) if (this.otherCell(e, cell) < 0) return true;
    return false;
  }

  /**
   * The cells around a vertex in angular order, with -1 for the outside.
   * A region touches itself only at this vertex if its cells form more than
   * one run in this cyclic list.
   */
  facesAround(v: number): number[] {
    const edges = Array.from(this.vertEdges(v));
    const angle = (e: number) => {
      const o = this.otherVertex(e, v);
      return Math.atan2(this.vy[o] - this.vy[v], this.vx[o] - this.vx[v]);
    };
    edges.sort((a, b) => angle(a) - angle(b));
    const out: number[] = [];
    for (let i = 0; i < edges.length; i++) {
      const a = edges[i];
      const b = edges[(i + 1) % edges.length];
      const a0 = this.edgeCells[a * 2];
      const a1 = this.edgeCells[a * 2 + 1];
      const b0 = this.edgeCells[b * 2];
      const b1 = this.edgeCells[b * 2 + 1];
      // The face between two consecutive edges is the cell they share.
      let f = -1;
      if (a0 >= 0 && (a0 === b0 || a0 === b1)) f = a0;
      else if (a1 >= 0 && (a1 === b0 || a1 === b1)) f = a1;
      out.push(f);
    }
    return out;
  }

  // ---------------------------------------------------------------- square

  hEdge(r: number, c: number): number {
    return r * this.w + c;
  }

  vEdge(r: number, c: number): number {
    return (this.h + 1) * this.w + r * (this.w + 1) + c;
  }

  vertex(r: number, c: number): number {
    return r * (this.w + 1) + c;
  }

  private buildSquare(): void {
    const { w, h } = this;
    this.numCells = w * h;
    this.numVertices = (w + 1) * (h + 1);
    this.numEdges = (h + 1) * w + h * (w + 1);

    this.cellStart = new Int32Array(this.numCells + 1);
    this.cellEdgeList = new Int32Array(this.numCells * 4);
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const cell = r * w + c;
        this.cellStart[cell + 1] = (cell + 1) * 4;
        this.cellEdgeList.set(
          [this.hEdge(r, c), this.vEdge(r, c + 1), this.hEdge(r + 1, c), this.vEdge(r, c)],
          cell * 4,
        );
      }
    }

    this.edgeCells = new Int32Array(this.numEdges * 2).fill(-1);
    this.edgeVerts = new Int32Array(this.numEdges * 2);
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

    const vStart: number[] = [0];
    const vList: number[] = [];
    this.vx = new Float64Array(this.numVertices);
    this.vy = new Float64Array(this.numVertices);
    for (let r = 0; r <= h; r++) {
      for (let c = 0; c <= w; c++) {
        const v = this.vertex(r, c);
        this.vx[v] = c;
        this.vy[v] = r;
        if (r > 0) vList.push(this.vEdge(r - 1, c));
        if (c < w) vList.push(this.hEdge(r, c));
        if (r < h) vList.push(this.vEdge(r, c));
        if (c > 0) vList.push(this.hEdge(r, c - 1));
        vStart.push(vList.length);
      }
    }
    this.vertStart = Int32Array.from(vStart);
    this.vertEdgeList = Int32Array.from(vList);
  }

  // ---------------------------------------------------------------- polygons

  /** Build the topology from cell outlines; shared corners and sides are merged. */
  private buildFromPolygons(polys: number[][][]): void {
    const vIndex = new Map<string, number>();
    const xs: number[] = [];
    const ys: number[] = [];
    const vertexOf = (x: number, y: number) => {
      const key = `${Math.round(x * 1000)},${Math.round(y * 1000)}`;
      let v = vIndex.get(key);
      if (v === undefined) {
        v = xs.length;
        vIndex.set(key, v);
        xs.push(x);
        ys.push(y);
      }
      return v;
    };

    const eIndex = new Map<number, number>();
    const edgeVerts: number[] = [];
    const edgeCells: number[] = [];
    const cellStart: number[] = [0];
    const cellEdges: number[] = [];
    polys.forEach((poly, cell) => {
      const vs = poly.map(([x, y]) => vertexOf(x, y));
      for (let i = 0; i < vs.length; i++) {
        const a = vs[i];
        const b = vs[(i + 1) % vs.length];
        const key = Math.min(a, b) * 1_000_000 + Math.max(a, b);
        let e = eIndex.get(key);
        if (e === undefined) {
          e = edgeVerts.length / 2;
          eIndex.set(key, e);
          edgeVerts.push(a, b);
          edgeCells.push(cell, -1);
        } else {
          edgeCells[e * 2 + 1] = cell;
        }
        cellEdges.push(e);
      }
      cellStart.push(cellEdges.length);
    });

    this.numCells = polys.length;
    this.numVertices = xs.length;
    this.numEdges = edgeVerts.length / 2;
    this.cellStart = Int32Array.from(cellStart);
    this.cellEdgeList = Int32Array.from(cellEdges);
    this.edgeVerts = Int32Array.from(edgeVerts);
    this.edgeCells = Int32Array.from(edgeCells);

    const perVertex: number[][] = Array.from({ length: this.numVertices }, () => []);
    for (let e = 0; e < this.numEdges; e++) {
      perVertex[edgeVerts[e * 2]].push(e);
      perVertex[edgeVerts[e * 2 + 1]].push(e);
    }
    this.vertStart = new Int32Array(this.numVertices + 1);
    perVertex.forEach((list, v) => (this.vertStart[v + 1] = this.vertStart[v] + list.length));
    this.vertEdgeList = Int32Array.from(perVertex.flat());

    // Shift coordinates to start at 0.
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    this.vx = Float64Array.from(xs, (x) => x - minX);
    this.vy = Float64Array.from(ys, (y) => y - minY);
  }

  private finish(): void {
    this.cx = new Float64Array(this.numCells);
    this.cy = new Float64Array(this.numCells);
    for (let c = 0; c < this.numCells; c++) {
      // Average of the corners (each corner appears as the first vertex of one side).
      let sx = 0;
      let sy = 0;
      const edges = this.cellEdges(c);
      const corners = new Set<number>();
      for (const e of edges) {
        corners.add(this.edgeVerts[e * 2]);
        corners.add(this.edgeVerts[e * 2 + 1]);
      }
      for (const v of corners) {
        sx += this.vx[v];
        sy += this.vy[v];
      }
      this.cx[c] = sx / corners.size;
      this.cy[c] = sy / corners.size;
      this.maxCellEdges = Math.max(this.maxCellEdges, edges.length);
    }
    for (let v = 0; v < this.numVertices; v++) {
      this.width = Math.max(this.width, this.vx[v]);
      this.height = Math.max(this.height, this.vy[v]);
    }
  }
}

// ------------------------------------------------------------------ shapes

/** Equilateral triangles of side 1.5 (about the area of a unit square). */
function trianglePolygons(w: number, h: number): number[][][] {
  const s = 1.5;
  const th = (s * Math.sqrt(3)) / 2;
  const polys: number[][][] = [];
  for (let r = 0; r < h; r++) {
    const y0 = r * th;
    const y1 = y0 + th;
    for (let i = 0; i < w; i++) {
      const x = (i * s) / 2;
      if ((i + r) % 2 === 0) {
        polys.push([[x, y1], [x + s / 2, y0], [x + s, y1]]);
      } else {
        polys.push([[x, y0], [x + s, y0], [x + s / 2, y1]]);
      }
    }
  }
  return polys;
}

/**
 * Cairo pentagonal tiling with equal sides. The lattice has W × H squares;
 * each square holds a short segment (horizontal or vertical in a checkerboard)
 * whose ends link to the square's corners. Every inner lattice edge then
 * belongs to exactly one pentagon. The lattice is chosen so that the number
 * of pentagons is close to w × h.
 */
function cairoPolygons(w: number, h: number): number[][][] {
  const W = Math.max(2, Math.round(w / Math.SQRT2));
  const H = Math.max(2, Math.round(h / Math.SQRT2));
  // Half segment length a with 2a = |corner - segment end|: 3a² + a − 1/2 = 0.
  const a = (Math.sqrt(7) - 1) / 6;
  const s = Math.SQRT2; // pentagon area about 1
  const horizontal = (i: number, j: number) => (i + j) % 2 === 0;
  /** Segment end of square (i, j) nearest to the given side. */
  const segEnd = (i: number, j: number, side: 'top' | 'bottom' | 'left' | 'right'): number[] => {
    const cx = i + 0.5;
    const cy = j + 0.5;
    if (horizontal(i, j)) {
      return side === 'left' ? [cx - a, cy] : side === 'right' ? [cx + a, cy] : [];
    }
    return side === 'top' ? [cx, cy - a] : side === 'bottom' ? [cx, cy + a] : [];
  };
  const polys: number[][][] = [];
  // Pentagon around the horizontal lattice edge (i, j)–(i + 1, j), between squares (i, j − 1) and (i, j).
  for (let j = 1; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const p: number[][] = [];
      if (horizontal(i, j - 1)) {
        // Above: horizontal segment → two ends; below: vertical segment → its top end.
        p.push([i, j], segEnd(i, j - 1, 'left'), segEnd(i, j - 1, 'right'), [i + 1, j], segEnd(i, j, 'top'));
      } else {
        p.push([i, j], segEnd(i, j - 1, 'bottom'), [i + 1, j], segEnd(i, j, 'right'), segEnd(i, j, 'left'));
      }
      polys.push(p);
    }
  }
  // Pentagon around the vertical lattice edge (i, j)–(i, j + 1), between squares (i − 1, j) and (i, j).
  for (let j = 0; j < H; j++) {
    for (let i = 1; i < W; i++) {
      const p: number[][] = [];
      if (horizontal(i - 1, j)) {
        // Left: horizontal segment → its right end; right: vertical segment → two ends.
        p.push([i, j], segEnd(i, j, 'top'), segEnd(i, j, 'bottom'), [i, j + 1], segEnd(i - 1, j, 'right'));
      } else {
        p.push([i, j], segEnd(i, j, 'left'), [i, j + 1], segEnd(i - 1, j, 'bottom'), segEnd(i - 1, j, 'top'));
      }
      polys.push(p);
    }
  }
  return polys.map((poly) => poly.map(([x, y]) => [x * s, y * s]));
}
