import { CROSS, LINE, UNKNOWN } from '../core/solver';
import type { Game } from './game';

const CELL = 40;
const PAD = 16;
const SVG_NS = 'http://www.w3.org/2000/svg';
/** Max distance (in cells) from an edge for a pointer to hit it. */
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
  private paintState: number | null = null;
  private lastEdge = -1;

  constructor(container: HTMLElement, game: Game, hideImpossible = true) {
    this.game = game;
    this.hideImpossible = hideImpossible;
    const { w, h } = game.grid;
    const width = w * CELL + PAD * 2;
    const height = h * CELL + PAD * 2;
    container.replaceChildren();
    this.svg = el('svg', {
      viewBox: `0 0 ${width} ${height}`,
      class: 'board',
      role: 'img',
      'aria-label': `Slitherlink puzzle, ${w} by ${h}`,
    });
    container.appendChild(this.svg);
    this.svg.style.setProperty('--cells', String(Math.max(w, h)));

    const gClues = el('g', { class: 'clues' }, this.svg);
    const gEdges = el('g', { class: 'edges' }, this.svg);
    const gCross = el('g', { class: 'crosses' }, this.svg);
    const gDots = el('g', { class: 'dots' }, this.svg);

    const grid = game.grid;
    for (let e = 0; e < grid.numEdges; e++) {
      const [x1, y1] = this.vertexXY(grid.edgeVerts[e * 2]);
      const [x2, y2] = this.vertexXY(grid.edgeVerts[e * 2 + 1]);
      this.edgeEls.push(el('line', { x1, y1, x2, y2, class: 'edge' }, gEdges));
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const s = 5;
      const g = el('g', { class: 'cross' }, gCross);
      el('line', { x1: mx - s, y1: my - s, x2: mx + s, y2: my + s }, g);
      el('line', { x1: mx - s, y1: my + s, x2: mx + s, y2: my - s }, g);
      this.crossEls.push(g);
    }

    for (let cell = 0; cell < grid.numCells; cell++) {
      const k = game.puzzle.clues[cell];
      if (k < 0) {
        this.clueEls.push(null);
        continue;
      }
      const r = Math.floor(cell / w);
      const c = cell % w;
      const t = el(
        'text',
        { x: PAD + (c + 0.5) * CELL, y: PAD + (r + 0.5) * CELL, class: 'clue' },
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
    const w1 = this.game.grid.w + 1;
    return [PAD + (v % w1) * CELL, PAD + Math.floor(v / w1) * CELL];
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

  private edgeAt(ev: PointerEvent): number {
    const ctm = this.svg.getScreenCTM();
    if (!ctm) return -1;
    const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(ctm.inverse());
    const fx = (p.x - PAD) / CELL;
    const fy = (p.y - PAD) / CELL;
    const grid = this.game.grid;
    const { w, h } = grid;

    let best = -1;
    let bestDist = HIT;
    // Horizontal edge candidate.
    const hr = Math.round(fy);
    const hc = Math.floor(fx);
    if (hr >= 0 && hr <= h && hc >= 0 && hc < w && !this.hidden?.[grid.hEdge(hr, hc)]) {
      const d = Math.abs(fy - hr);
      if (d < bestDist) {
        bestDist = d;
        best = grid.hEdge(hr, hc);
      }
    }
    // Vertical edge candidate.
    const vc = Math.round(fx);
    const vr = Math.floor(fy);
    if (vc >= 0 && vc <= w && vr >= 0 && vr < h && !this.hidden?.[grid.vEdge(vr, vc)]) {
      const d = Math.abs(fx - vc);
      if (d < bestDist) best = grid.vEdge(vr, vc);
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
