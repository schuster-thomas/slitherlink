import { CROSS, LINE, UNKNOWN } from '../core/solver';
import type { Game } from './game';

const CELL = 40;
const PAD = 16;
const SVG_NS = 'http://www.w3.org/2000/svg';
/** Max distance (in edge lengths) from an edge for a pointer to hit it. */
const HIT = 0.32;

function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  parent?: Element,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  parent?.appendChild(node);
  return node;
}

/**
 * SVG view of a game. Click/tap cycles an edge empty → line → ✕ → empty,
 * right-click toggles ✕, dragging paints the chosen state along edges.
 */
export class Board {
  readonly svg: SVGSVGElement;
  private readonly game: Game;
  private readonly edgeEls: SVGLineElement[] = [];
  private readonly crossEls: SVGGElement[] = [];
  private readonly clueEls: (SVGTextElement | null)[] = [];
  private hideImpossible = true;
  /** Edges currently hidden by the help; they ignore input. */
  private hidden: Uint8Array | null = null;
  /** Pointer hit radius in board units. */
  private readonly hitRadius: number;
  private paintState: number | null = null;
  private lastEdge = -1;

  constructor(container: HTMLElement, game: Game, hideImpossible = true) {
    this.game = game;
    this.hideImpossible = hideImpossible;
    const grid = game.grid;
    const { w, h } = grid;
    const width = grid.width * CELL + PAD * 2;
    const height = grid.height * CELL + PAD * 2;
    container.replaceChildren();
    this.svg = el('svg', {
      viewBox: `0 0 ${width} ${height}`,
      class: 'board',
      role: 'img',
      'aria-label': `Slitherlink puzzle, ${w} by ${h}`,
    });
    container.appendChild(this.svg);
    this.svg.style.setProperty('--cells', String(Math.max(grid.width, grid.height)));

    const gClues = el('g', { class: 'clues' }, this.svg);
    const gEdges = el('g', { class: 'edges' }, this.svg);
    const gCross = el('g', { class: 'crosses' }, this.svg);
    const gDots = el('g', { class: 'dots' }, this.svg);

    let edgeSum = 0;
    for (let e = 0; e < grid.numEdges; e++) {
      const [x1, y1] = this.vertexXY(grid.edgeVerts[e * 2]);
      const [x2, y2] = this.vertexXY(grid.edgeVerts[e * 2 + 1]);
      this.edgeEls.push(el('line', { x1, y1, x2, y2, class: 'edge' }, gEdges));
      edgeSum += Math.hypot(x2 - x1, y2 - y1);
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const s = 5;
      const g = el('g', { class: 'cross' }, gCross);
      el('line', { x1: mx - s, y1: my - s, x2: mx + s, y2: my + s }, g);
      el('line', { x1: mx - s, y1: my + s, x2: mx + s, y2: my - s }, g);
      this.crossEls.push(g);
    }
    this.hitRadius = (HIT * edgeSum) / Math.max(1, grid.numEdges);

    // Clue size: fits the smallest cell (22px in a square cell).
    const fontSize = Math.min(22, 1.1 * minInradius(grid) * CELL);

    for (let cell = 0; cell < grid.numCells; cell++) {
      const k = game.puzzle.clues[cell];
      if (k < 0) {
        this.clueEls.push(null);
        continue;
      }
      const t = el(
        'text',
        {
          x: PAD + grid.cx[cell] * CELL,
          y: PAD + grid.cy[cell] * CELL,
          class: 'clue',
          style: `font-size: ${fontSize.toFixed(1)}px`,
        },
        gClues,
      );
      t.textContent = String(k);
      this.clueEls.push(t);
    }

    for (let v = 0; v < grid.numVertices; v++) {
      const [x, y] = this.vertexXY(v);
      el('circle', { cx: x, cy: y, r: 3.2, class: 'dot' }, gDots);
    }

    this.svg.addEventListener('pointerdown', this.onDown);
    this.svg.addEventListener('pointermove', this.onMove);
    this.svg.addEventListener('pointerup', this.onUp);
    this.svg.addEventListener('pointercancel', this.onUp);
    this.svg.addEventListener('contextmenu', (ev) => ev.preventDefault());

    game.onChange(() => this.render());
    this.render();
  }

  private vertexXY(v: number): [number, number] {
    const grid = this.game.grid;
    return [PAD + grid.vx[v] * CELL, PAD + grid.vy[v] * CELL];
  }

  /** Hide edges that can no longer be part of the loop (the "help"). */
  setHideImpossible(on: boolean): void {
    this.hideImpossible = on;
    this.render();
  }

  render(): void {
    const game = this.game;
    const impossible = this.hideImpossible ? game.impossibleEdges() : null;
    this.hidden = impossible;
    for (let e = 0; e < this.edgeEls.length; e++) {
      const s = game.edges[e];
      const cls =
        s === LINE ? 'edge on' : s === CROSS || impossible?.[e] ? 'edge off' : 'edge';
      this.edgeEls[e].setAttribute('class', cls);
      this.crossEls[e].setAttribute('class', s === CROSS ? 'cross on' : 'cross');
    }
    for (let cell = 0; cell < this.clueEls.length; cell++) {
      const t = this.clueEls[cell];
      if (t) t.setAttribute('class', `clue ${game.clueStatus(cell)}`);
    }
    this.svg.classList.toggle('solved', game.solved);
  }

  /** Briefly highlight the given edges. */
  flash(edges: number[]): void {
    for (const e of edges) {
      const target = this.game.edges[e] === CROSS ? this.crossEls[e] : this.edgeEls[e];
      target.classList.add('wrong');
    }
    if (edges.length > 0) setTimeout(() => this.render(), 2000);
  }

  // ---- input

  /** The visible edge nearest to the pointer, or -1 if none is close enough. */
  private edgeAt(ev: PointerEvent): number {
    const ctm = this.svg.getScreenCTM();
    if (!ctm) return -1;
    const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(ctm.inverse());
    const grid = this.game.grid;
    let best = -1;
    let bestDist = this.hitRadius;
    for (let e = 0; e < grid.numEdges; e++) {
      if (this.hidden?.[e]) continue;
      const [x1, y1] = this.vertexXY(grid.edgeVerts[e * 2]);
      const [x2, y2] = this.vertexXY(grid.edgeVerts[e * 2 + 1]);
      const d = segmentDistance(p.x, p.y, x1, y1, x2, y2);
      if (d < bestDist) {
        bestDist = d;
        best = e;
      }
    }
    return best;
  }

  private onDown = (ev: PointerEvent): void => {
    if (ev.button !== 0 && ev.button !== 2) return;
    const e = this.edgeAt(ev);
    if (e < 0) return;
    ev.preventDefault();
    const cur = this.game.edges[e];
    if (ev.button === 2 || ev.shiftKey) {
      this.paintState = cur === CROSS ? UNKNOWN : CROSS;
    } else {
      this.paintState = cur === UNKNOWN ? LINE : cur === LINE ? CROSS : UNKNOWN;
    }
    this.svg.setPointerCapture(ev.pointerId);
    this.game.beginStroke();
    this.lastEdge = e;
    this.game.strokeSet(e, this.paintState);
  };

  private onMove = (ev: PointerEvent): void => {
    if (this.paintState === null) return;
    const e = this.edgeAt(ev);
    if (e < 0 || e === this.lastEdge) return;
    this.lastEdge = e;
    this.game.strokeSet(e, this.paintState);
  };

  private onUp = (): void => {
    if (this.paintState === null) return;
    this.paintState = null;
    this.lastEdge = -1;
    this.game.endStroke();
  };
}

function segmentDistance(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** Smallest distance from a cell centre to its sides (in grid units). */
function minInradius(grid: Game['grid']): number {
  let min = Infinity;
  for (let c = 0; c < grid.numCells; c++) {
    for (const e of grid.cellEdges(c)) {
      const a = grid.edgeVerts[e * 2];
      const b = grid.edgeVerts[e * 2 + 1];
      const d = segmentDistance(grid.cx[c], grid.cy[c], grid.vx[a], grid.vy[a], grid.vx[b], grid.vy[b]);
      min = Math.min(min, d);
    }
  }
  return min;
}
