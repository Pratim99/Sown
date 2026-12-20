/**
 * SVG rendering of the Sown board (the "Simple board" and the board
 * shown while the 3D board loads). Draws the static black lacquer board, the royal-blue lacquer ring with gold inlay and brass cups,
 * turned cups and enamel wells once, then redraws the dynamic layers (ownership tints, beads, highlights,
 * direction arrows, ghost previews) on demand. It owns no game logic: it
 * reports clicks/hover through BoardHandlers and draws what it is told.
 */
import {
  DIRECTIONS, INNER_WELLS, OUTER_WELLS, PLAYER_NAMES, RING_CELLS, SIZE,
  cellAt, cellName, cloneState, colOf, isRing, isWell, ownerOf, rowOf, sowPath,
  type Cell, type GameState, type Player, type SowMove,
} from '../../../core';
import { GAME_NAME } from '../../../brand';
import { clearChildren, sleep, svgEl } from '../../dom';
import { beadTap } from '../../../platform/haptics';
import {
  BEAD_R, BRASS_CUP_R, CELL, CUP_R, MAX_DRAWN_BEADS, ORIGIN, RING_SPOT_R, VIEW,
  beadOffsets, cellCenter, cellCorner, type Point,
} from '../geometry';
import {
  EMPTY_OVERLAY, type ArrowSpec, type BoardHandlers, type BoardRenderer, type OverlaySpec, type StaleCheck,
} from '../types';
import { DEF, buildDefs, ref } from './svgDefs';

/** Milliseconds between bead drops in the sow animation. */
const DROP_MS = 120;

/** Field files a..h for the engraved coordinates. */
const FILES = 'abcdefgh';

/** Inner edge of the entry ring band and outer edge of the field, in user units. */
const FIELD_MIN = ORIGIN + CELL;
const FIELD_MAX = ORIGIN + CELL * (SIZE - 1);
const GRID_MAX = ORIGIN + CELL * SIZE;

/** True for the four corner cells of the ring, which carry compass stars instead of brass cups. */
function isCornerCell(cell: Cell): boolean {
  const edge = (n: number): boolean => n === 0 || n === SIZE - 1;
  return edge(rowOf(cell)) && edge(colOf(cell));
}

/** Renders the board into an SVG and keeps references to its dynamic layers. */
export class BoardView implements BoardRenderer {
  /** The root SVG element (already inserted into the container). */
  readonly svg: SVGSVGElement;
  private readonly ownershipLayer: SVGGElement;
  private readonly lastMoveLayer: SVGGElement;
  private readonly beadLayer: SVGGElement;
  private readonly highlightLayer: SVGGElement;
  private readonly ghostLayer: SVGGElement;
  private readonly arrowLayer: SVGGElement;
  private readonly hitTitles = new Map<Cell, SVGTitleElement>();

  /**
   * Builds the board inside `container` and wires pointer events to `handlers`.
   * The expensive filtered artwork (lacquer, cups) lives in its own SVG on
   * its own compositing layer, so redrawing beads and highlights never forces
   * the lacquer filter to run again.
   */
  constructor(container: HTMLElement, private readonly handlers: BoardHandlers) {
    const staticSvg = svgEl('svg', { viewBox: `0 0 ${VIEW} ${VIEW}`, class: 'board-svg board-static', 'aria-hidden': 'true' });
    staticSvg.appendChild(buildDefs());
    this.drawFrame(staticSvg);
    this.drawEntryRing(staticSvg);
    this.drawField(staticSvg);
    this.drawCoordinates(staticSvg);

    this.svg = svgEl('svg', {
      viewBox: `0 0 ${VIEW} ${VIEW}`,
      class: 'board-svg board-dynamic',
      role: 'img',
      'aria-label': `${GAME_NAME} board`,
    });
    this.ownershipLayer = svgEl('g', { class: 'layer-ownership' }, this.svg);
    this.lastMoveLayer = svgEl('g', { class: 'layer-last', 'pointer-events': 'none' }, this.svg);
    this.highlightLayer = svgEl('g', { class: 'layer-highlight', 'pointer-events': 'none' }, this.svg);
    this.beadLayer = svgEl('g', { class: 'layer-beads', 'pointer-events': 'none' }, this.svg);
    this.ghostLayer = svgEl('g', { class: 'layer-ghost', 'pointer-events': 'none' }, this.svg);
    this.drawHitAreas();
    this.arrowLayer = svgEl('g', { class: 'layer-arrows' }, this.svg);
    this.svg.addEventListener('click', (e) => this.onSvgClick(e));
    container.append(staticSvg, this.svg);
  }

  // ---------------------------------------------------------------- static board

  /** Draws the black lacquer slab: a softly lit black panel with a bevelled outer edge. */
  private drawFrame(root: SVGSVGElement): void {
    const g = svgEl('g', { class: 'frame' }, root);
    svgEl('rect', { x: 2, y: 2, width: VIEW - 4, height: VIEW - 4, rx: 10, fill: ref(DEF.slab) }, g);
    svgEl('rect', { x: 2, y: 2, width: VIEW - 4, height: VIEW - 4, rx: 10, fill: ref(DEF.sheen) }, g);
    svgEl('rect', {
      x: 3.5, y: 3.5, width: VIEW - 7, height: VIEW - 7, rx: 9,
      fill: 'none', stroke: ref(DEF.frameBevel), 'stroke-width': 4,
    }, g);
  }

  /**
   * Draws the royal-blue lacquer band covering the 36 ring cells, inlaid with
   * a gold line along each edge, a brass cup in every side cell and a gold
   * compass star in each corner cell.
   */
  private drawEntryRing(root: SVGSVGElement): void {
    const g = svgEl('g', { class: 'entry-ring' }, root);
    const o = ORIGIN;
    const outer = `M${o + 5},${o} H${GRID_MAX - 5} Q${GRID_MAX},${o} ${GRID_MAX},${o + 5} V${GRID_MAX - 5}`
      + ` Q${GRID_MAX},${GRID_MAX} ${GRID_MAX - 5},${GRID_MAX} H${o + 5} Q${o},${GRID_MAX} ${o},${GRID_MAX - 5}`
      + ` V${o + 5} Q${o},${o} ${o + 5},${o} Z`;
    const inner = `M${FIELD_MIN},${FIELD_MIN} V${FIELD_MAX} H${FIELD_MAX} V${FIELD_MIN} Z`;
    const band = svgEl('g', { filter: ref(DEF.insetSoft) }, g);
    svgEl('path', { d: outer + inner, 'fill-rule': 'evenodd', fill: '#141e60', filter: ref(DEF.lacquer) }, band);

    /** Inlays one thin, solid gold line `inset` units in from the ring's outer or inner edge. */
    const inlay = (inset: number, outerEdge: boolean): void => {
      const lo = outerEdge ? o + inset : FIELD_MIN - inset;
      const hi = outerEdge ? GRID_MAX - inset : FIELD_MAX + inset;
      svgEl('rect', {
        x: lo, y: lo, width: hi - lo, height: hi - lo, rx: outerEdge ? 4 : 1,
        fill: 'none', stroke: ref(DEF.gold), 'stroke-width': 2.4,
      }, g);
    };
    inlay(6, true);
    inlay(6, false);

    for (const cell of RING_CELLS) {
      const c = cellCenter(cell);
      if (isCornerCell(cell)) this.drawCompassStar(g, c);
      else this.drawBrassCup(g, c);
    }
  }

  /** Draws one brass cup set into the lacquer: contact shadow, rolled rim and concave dish. */
  private drawBrassCup(parent: SVGGElement, p: Point): void {
    svgEl('circle', { cx: p.x + 1, cy: p.y + 2.5, r: BRASS_CUP_R + 1.5, fill: '#02040f', 'fill-opacity': 0.55 }, parent);
    svgEl('circle', { cx: p.x, cy: p.y, r: BRASS_CUP_R, fill: ref(DEF.brassRim) }, parent);
    svgEl('circle', { cx: p.x, cy: p.y, r: BRASS_CUP_R - 4, fill: ref(DEF.brassDish) }, parent);
  }

  /**
   * Draws an inlaid eight-point gold compass star centred on `p`: four long
   * and four short points, each split into a lit and a shaded half so it
   * reads as faceted metal, inside a thin gold circle.
   */
  private drawCompassStar(parent: SVGGElement, p: Point): void {
    const g = svgEl('g', { transform: `translate(${p.x} ${p.y})` }, parent);
    svgEl('circle', { r: 21, fill: 'none', stroke: ref(DEF.gold), 'stroke-width': 1.2 }, g);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 - Math.PI / 2;
      const len = i % 2 === 0 ? 32 : 19;
      const tip = `${(Math.cos(a) * len).toFixed(2)},${(Math.sin(a) * len).toFixed(2)}`;
      for (const side of [-1, 1]) {
        const b = a + side * (Math.PI / 4);
        const waist = `${(Math.cos(b) * 5).toFixed(2)},${(Math.sin(b) * 5).toFixed(2)}`;
        svgEl('polygon', { points: `0,0 ${tip} ${waist}`, fill: side < 0 ? '#e9bf62' : '#9c7126' }, g);
      }
    }
  }

  /** Draws the inner field: 56 carved cups and 8 enamel wells. */
  private drawField(root: SVGSVGElement): void {
    const g = svgEl('g', { class: 'field' }, root);
    // Thin shadow where the field meets the ring, so the ring reads as inlaid above it.
    svgEl('rect', {
      x: FIELD_MIN + 1, y: FIELD_MIN + 1, width: FIELD_MAX - FIELD_MIN - 2, height: FIELD_MAX - FIELD_MIN - 2,
      fill: 'none', stroke: '#0b0502', 'stroke-opacity': 0.4, 'stroke-width': 4,
    }, g);

    const plain: Point[] = [];
    for (let r = 1; r < SIZE - 1; r++) {
      for (let c = 1; c < SIZE - 1; c++) {
        const cell = cellAt(r, c);
        if (!isWell(cell)) plain.push(cellCenter(cell));
      }
    }
    const cups = svgEl('g', { filter: ref(DEF.inset) }, g);
    for (const p of plain) svgEl('circle', { cx: p.x, cy: p.y, r: CUP_R, fill: ref(DEF.cupShade) }, cups);
    // The lit far rim of each cup.
    const rims = svgEl('g', { 'pointer-events': 'none', fill: 'none' }, g);
    for (const p of plain) svgEl('circle', { cx: p.x, cy: p.y, r: CUP_R + 0.8, stroke: ref(DEF.cupRim), 'stroke-width': 2 }, rims);
    for (const w of OUTER_WELLS) this.drawWell(g, w, DEF.enamelCrimson);
    for (const w of INNER_WELLS) this.drawWell(g, w, DEF.enamelEmerald);
  }

  /** Draws one enamel well: glazed colour `enamelId`, a soft glint and a gold bezel. */
  private drawWell(parent: SVGGElement, cell: Cell, enamelId: string): void {
    const p = cellCenter(cell);
    const g = svgEl('g', { class: 'well' }, parent);
    svgEl('circle', { cx: p.x + 1, cy: p.y + 3, r: CUP_R + 3, fill: '#120803', 'fill-opacity': 0.4 }, g);
    svgEl('circle', { cx: p.x, cy: p.y, r: CUP_R + 1, fill: ref(enamelId) }, g);
    svgEl('ellipse', {
      cx: p.x - CUP_R * 0.32, cy: p.y - CUP_R * 0.36, rx: CUP_R * 0.3, ry: CUP_R * 0.18,
      fill: ref(DEF.enamelGlint), transform: `rotate(-30 ${p.x - CUP_R * 0.32} ${p.y - CUP_R * 0.36})`,
    }, g);
    svgEl('circle', { cx: p.x, cy: p.y, r: CUP_R + 2, fill: 'none', stroke: ref(DEF.gold), 'stroke-width': 3 }, g);
  }

  /** Engraves file letters a-h above/below and ranks 1-8 left/right of the field. */
  private drawCoordinates(root: SVGSVGElement): void {
    const g = svgEl('g', { class: 'coords', filter: ref(DEF.engrave) }, root);
    const mid = ORIGIN / 2 + 4;
    for (let i = 0; i < 8; i++) {
      const x = ORIGIN + (i + 1) * CELL + CELL / 2;
      const y = ORIGIN + (i + 1) * CELL + CELL / 2;
      for (const ty of [mid, VIEW - mid]) {
        svgEl('text', { x, y: ty, class: 'coord' }, g).textContent = FILES[i];
      }
      for (const tx of [mid, VIEW - mid]) {
        svgEl('text', { x: tx, y, class: 'coord' }, g).textContent = String(8 - i);
      }
    }
  }

  /** Adds one transparent, clickable square per grid cell, each with a tooltip title. */
  private drawHitAreas(): void {
    const g = svgEl('g', { class: 'layer-hit' }, this.svg);
    for (let cell = 0; cell < SIZE * SIZE; cell++) {
      const p = cellCorner(cell);
      const rect = svgEl('rect', {
        x: p.x, y: p.y, width: CELL, height: CELL, fill: 'transparent', class: 'hit', 'data-cell': cell,
      }, g);
      this.hitTitles.set(cell, svgEl('title', {}, rect));
    }
  }

  // ---------------------------------------------------------------- input

  /** Routes a click on the SVG to the matching handler: arrow, cell, or background. */
  private onSvgClick(e: MouseEvent): void {
    const target = e.target as Element;
    const arrow = target.closest('[data-dir]');
    if (arrow) {
      const pointerType = (e as PointerEvent).pointerType ?? 'mouse';
      this.handlers.onArrowClick(Number(arrow.getAttribute('data-dir')), pointerType);
      return;
    }
    const hit = target.closest('[data-cell]');
    if (hit) {
      this.handlers.onCellClick(Number(hit.getAttribute('data-cell')));
      return;
    }
    this.handlers.onBackgroundClick();
  }

  // ---------------------------------------------------------------- dynamic layers

  /**
   * Redraws ownership tints, beads and tooltips for `state`. If `drop` is set,
   * the newest bead of that player in that cell gets a falling animation.
   */
  renderPosition(state: GameState, drop?: { cell: Cell; player: Player }): void {
    clearChildren(this.ownershipLayer);
    clearChildren(this.beadLayer);
    for (let cell = 0; cell < SIZE * SIZE; cell++) {
      const [d, l] = state.beads[cell];
      const owner = ownerOf(state, cell);
      if (owner !== null) this.drawOwnership(state, cell, owner);
      if (d + l > 0) {
        const dropPlayer = drop && drop.cell === cell ? drop.player : null;
        this.drawStack(cell, d, l, dropPlayer);
      }
      this.hitTitles.get(cell)!.textContent = this.describeCell(state, cell, owner);
    }
  }

  /** Builds the tooltip text for a cell: name, bead counts and owner. */
  private describeCell(state: GameState, cell: Cell, owner: Player | null): string {
    const [d, l] = state.beads[cell];
    const kind = isRing(cell) ? 'entry ring' : isWell(cell) ? 'well' : 'square';
    const parts = [`${cellName(cell)} (${kind})`];
    if (d + l > 0) parts.push(`Dark ${d} · Light ${l}`);
    if (owner !== null) {
      const tied = d === l && isWell(cell);
      parts.push(`owned by ${PLAYER_NAMES[owner]}${tied ? ' (tie: last sower)' : ''}`);
    }
    return parts.join(' — ');
  }

  /**
   * Marks a field square as owned: a soft tint on plain squares, a coloured
   * halo on wells (dashed when the well is tied and owned by its last sower).
   */
  private drawOwnership(state: GameState, cell: Cell, owner: Player): void {
    const p = cellCenter(cell);
    const corner = cellCorner(cell);
    const cls = owner === 0 ? 'own-dark' : 'own-light';
    svgEl('rect', {
      x: corner.x + 3, y: corner.y + 3, width: CELL - 6, height: CELL - 6, rx: 12, class: `own-tint ${cls}`,
    }, this.ownershipLayer);
    if (!isWell(cell)) return;
    const [d, l] = state.beads[cell];
    const tied = d === l;
    svgEl('circle', {
      cx: p.x, cy: p.y, r: CUP_R + 6.5, class: `own-halo ${cls}`,
      'stroke-dasharray': tied ? '5 4' : undefined,
    }, this.ownershipLayer);
    if (tied) {
      // A small pennant in the last sower's colour marks a tie-break owner.
      const g = svgEl('g', { transform: `translate(${p.x + 30} ${p.y - 30})`, class: 'tie-mark' }, this.ownershipLayer);
      svgEl('circle', { r: 7.5, fill: owner === 0 ? '#121216' : '#f4ecd9', stroke: ref(DEF.gold), 'stroke-width': 1.6 }, g);
      svgEl('text', { y: 3.2, class: `tie-text ${cls}` }, g).textContent = '=';
    }
  }

  /**
   * Draws a cell's beads: up to MAX_DRAWN_BEADS clustered spheres (dark first),
   * plus count badges when the stack is larger than that.
   */
  private drawStack(cell: Cell, dark: number, light: number, dropPlayer: Player | null): void {
    const p = cellCenter(cell);
    const total = dark + light;
    let showDark = dark;
    let showLight = light;
    if (total > MAX_DRAWN_BEADS) {
      if (dark === 0) showDark = 0;
      else if (light === 0) showDark = MAX_DRAWN_BEADS;
      else showDark = Math.min(MAX_DRAWN_BEADS - 1, Math.max(1, Math.round((MAX_DRAWN_BEADS * dark) / total)));
      showLight = MAX_DRAWN_BEADS - showDark;
    }
    const colours: Player[] = [...Array(showDark).fill(0), ...Array(showLight).fill(1)];
    const offsets = beadOffsets(colours.length);
    // Pair colours with slots by angle so each colour stays together in the cluster.
    const slots = offsets
      .map((o, i) => ({ o, key: colours.length > 1 ? Math.atan2(o.y, o.x) : i }))
      .sort((a, b) => a.key - b.key)
      .map((s, i) => ({ o: s.o, player: colours[i] }))
      .sort((a, b) => a.o.y - b.o.y);
    const dropIndex = dropPlayer === null ? -1 : slots.map((s) => s.player).lastIndexOf(dropPlayer);
    const g = svgEl('g', { transform: `translate(${p.x} ${p.y})` }, this.beadLayer);
    slots.forEach((s, i) => this.drawBead(g, s.o, s.player, i === dropIndex));
    if (total > MAX_DRAWN_BEADS) {
      if (dark > 0) this.drawBadge(g, -20, 0, dark);
      if (light > 0) this.drawBadge(g, 20, 1, light);
    }
  }

  /** Draws one glossy bead sphere with shadow and specular highlight at `o`. */
  private drawBead(parent: SVGGElement, o: Point, player: Player, dropping: boolean, ghost = false): void {
    const pos = svgEl('g', { transform: `translate(${o.x.toFixed(1)} ${o.y.toFixed(1)})` }, parent);
    const g = svgEl('g', { class: `bead${dropping ? ' bead-drop' : ''}${ghost ? ' bead-ghost' : ''}` }, pos);
    svgEl('ellipse', { cx: 2.5, cy: 5, rx: BEAD_R + 2, ry: BEAD_R * 0.85, fill: ref(DEF.beadShadow) }, g);
    svgEl('circle', {
      r: BEAD_R, fill: ref(player === 0 ? DEF.beadDark : DEF.beadLight),
      stroke: player === 0 ? '#6a7080' : '#8f7f60', 'stroke-width': player === 0 ? 0.9 : 0.6, 'stroke-opacity': player === 0 ? 0.75 : 0.6,
    }, g);
    if (player === 1) svgEl('circle', { r: BEAD_R - 0.5, fill: ref(DEF.beadIris) }, g);
    svgEl('ellipse', {
      cx: -4, cy: -5, rx: 4, ry: 2.6, transform: 'rotate(-30 -4 -5)',
      fill: '#fff', 'fill-opacity': player === 0 ? 0.75 : 0.95,
    }, g);
    svgEl('path', {
      d: `M ${-BEAD_R * 0.6} ${BEAD_R * 0.55} A ${BEAD_R * 0.85} ${BEAD_R * 0.85} 0 0 0 ${BEAD_R * 0.6} ${BEAD_R * 0.55}`,
      fill: 'none', stroke: player === 0 ? '#a9bbe0' : '#fff', 'stroke-opacity': player === 0 ? 0.55 : 0.5,
      'stroke-width': 1.3, 'stroke-linecap': 'round',
    }, g);
  }

  /** Draws a small count pill (dark or ivory) below a large stack. */
  private drawBadge(parent: SVGGElement, x: number, player: Player, count: number): void {
    const g = svgEl('g', { transform: `translate(${x} 30)`, class: `badge badge-${player === 0 ? 'dark' : 'light'}` }, parent);
    svgEl('rect', { x: -15, y: -10.5, width: 30, height: 21, rx: 10.5 }, g);
    svgEl('text', { y: 5.4 }, g).textContent = String(count);
  }

  /** Redraws highlights, selection, arrows, ghost preview and last-move marks. */
  renderOverlay(spec: OverlaySpec): void {
    clearChildren(this.highlightLayer);
    clearChildren(this.ghostLayer);
    clearChildren(this.arrowLayer);
    clearChildren(this.lastMoveLayer);
    this.drawLastMove(spec);
    for (const cell of spec.targets) {
      const p = cellCenter(cell);
      const r = isRing(cell) ? RING_SPOT_R + 2 : CUP_R + 4;
      svgEl('circle', { cx: p.x, cy: p.y, r, class: 'target-ring', filter: ref(DEF.glow) }, this.highlightLayer);
    }
    this.svg.classList.toggle('has-targets', spec.targets.length > 0);
    const hits = this.svg.querySelectorAll<SVGRectElement>('rect.hit');
    const targetSet = new Set(spec.targets);
    hits.forEach((h) => h.classList.toggle('clickable', targetSet.has(Number(h.dataset.cell))));
    if (spec.selected !== null) {
      const p = cellCenter(spec.selected);
      svgEl('circle', { cx: p.x, cy: p.y, r: CUP_R + 6, class: 'selected-ring', filter: ref(DEF.glow) }, this.highlightLayer);
      for (const a of spec.arrows) this.drawArrow(spec.selected, a, spec.ghost?.dir === a.dir);
    }
    if (spec.ghost) this.drawGhost(spec.selected, spec.ghost);
  }

  /** Draws faint marks for the previous turn: the placed bead's cell and the sow line. */
  private drawLastMove(spec: OverlaySpec): void {
    if (spec.lastPlace !== null) {
      const p = cellCenter(spec.lastPlace);
      svgEl('circle', { cx: p.x, cy: p.y, r: RING_SPOT_R + 4, class: 'last-place' }, this.lastMoveLayer);
    }
    if (spec.lastSow && spec.lastSow.path.length > 0) {
      const pts = [spec.lastSow.from, ...spec.lastSow.path].map(cellCenter);
      svgEl('polyline', { points: pts.map((q) => `${q.x},${q.y}`).join(' '), class: 'last-sow' }, this.lastMoveLayer);
      const a = pts[0];
      svgEl('circle', { cx: a.x, cy: a.y, r: 6, class: 'last-sow-origin' }, this.lastMoveLayer);
    }
  }

  /** Draws one gold direction arrow beside the selected cell. */
  private drawArrow(from: Cell, spec: ArrowSpec, active: boolean): void {
    const p = cellCenter(from);
    const [dr, dc] = DIRECTIONS[spec.dir];
    const dist = CELL * 0.66;
    const angle = (Math.atan2(dr, dc) * 180) / Math.PI;
    const g = svgEl('g', {
      transform: `translate(${p.x + dc * dist} ${p.y + dr * dist})`,
      class: `arrow${spec.enabled ? '' : ' disabled'}${active ? ' active' : ''}`,
      'data-dir': spec.enabled ? spec.dir : undefined,
    }, this.arrowLayer);
    svgEl('circle', { r: 22, class: 'arrow-hit' }, g);
    svgEl('circle', { r: 15.5, class: 'arrow-disc' }, g);
    svgEl('path', { d: 'M -7.5 0 H 6.5 M 1 -5.5 L 7 0 L 1 5.5', class: 'arrow-chevron', transform: `rotate(${angle})` }, g);
    if (spec.enabled) {
      /** Hover previews are for mouse/pen only; touch previews on the first tap instead. */
      const hoverable = (e: PointerEvent): boolean => e.pointerType === 'mouse' || e.pointerType === 'pen';
      g.addEventListener('pointerenter', (e) => { if (hoverable(e)) this.handlers.onArrowHover(spec.dir); });
      g.addEventListener('pointerleave', (e) => { if (hoverable(e)) this.handlers.onArrowHover(null); });
    }
  }

  /** Draws translucent beads and a dashed gold line where a previewed sow would land. */
  private drawGhost(from: Cell | null, ghost: NonNullable<OverlaySpec['ghost']>): void {
    const pts = (from !== null ? [from, ...ghost.path] : [...ghost.path]).map(cellCenter);
    svgEl('polyline', { points: pts.map((q) => `${q.x},${q.y}`).join(' '), class: 'ghost-line' }, this.ghostLayer);
    ghost.path.forEach((cell, i) => {
      const p = cellCenter(cell);
      svgEl('circle', { cx: p.x, cy: p.y, r: (isRing(cell) ? RING_SPOT_R : CUP_R) + 1, class: 'ghost-ring' }, this.ghostLayer);
      const g = svgEl('g', { transform: `translate(${p.x + 17} ${p.y - 17})` }, this.ghostLayer);
      this.drawBead(g, { x: 0, y: 0 }, ghost.player, false, true);
      svgEl('text', { x: -30, y: -11, class: 'ghost-index' }, g).textContent = String(i + 1);
    });
  }

  // ---------------------------------------------------------------- animation

  /**
   * Animates a sow: the mover's beads vanish from the origin, then drop one at
   * a time along the path. Stops early (without drawing) once `isStale()`
   * turns true, e.g. after New game or Undo.
   */
  async animateSow(prev: GameState, move: SowMove, isStale: StaleCheck): Promise<void> {
    const me = prev.toMove;
    const count = prev.beads[move.from][me];
    const path = sowPath(move.from, move.dir, count) ?? [];
    const frame = cloneState(prev);
    frame.beads[move.from][me] = 0;
    this.renderOverlay(EMPTY_OVERLAY);
    this.renderPosition(frame);
    for (const cell of path) {
      await sleep(DROP_MS);
      if (isStale()) return;
      frame.beads[cell][me] += 1;
      frame.lastSower[cell] = me;
      this.renderPosition(frame, { cell, player: me });
      beadTap();
    }
    await sleep(DROP_MS * 1.5);
  }

  /** Animates a placement by dropping the new bead into its ring cell. */
  async animatePlace(next: GameState, cell: Cell, player: Player, isStale: StaleCheck): Promise<void> {
    this.renderOverlay(EMPTY_OVERLAY);
    this.renderPosition(next, { cell, player });
    beadTap();
    await sleep(DROP_MS * 2);
    if (isStale()) return;
  }
}
