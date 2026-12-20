/**
 * The Three.js board: a black lacquer slab with carved cups, a lacquered royal-blue
 * entry ring with gold inlay and brass cups, and enamel wells, lit like an object on
 * a table. It implements the same BoardRenderer contract as the SVG board,
 * so the game controller drives it in exactly the same way.
 *
 * This module (and Three.js with it) is loaded lazily by BoardSwitcher after
 * the page is already playable on the SVG board, so it never delays the
 * first paint.
 *
 * Performance notes:
 *  - Render on demand: nothing is drawn unless something changed (a new
 *    position, overlay, hover, camera move or animation frame). An idle board
 *    costs no GPU time and no battery.
 *  - Instancing: every repeated object (cups, beads, rings, dots) is one
 *    InstancedMesh, so a full board is roughly 25 draw calls.
 *  - Textures are painted procedurally (textures.ts); nothing is downloaded.
 */
import {
  ACESFilmicToneMapping, Color, DirectionalLight, HemisphereLight, PCFShadowMap, PMREMGenerator,
  Plane, Raycaster, SRGBColorSpace, Scene, Vector2, Vector3, WebGLRenderer, type Group,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { cloneState, sowPath, type Cell, type GameState, type Player, type SowMove } from '../../../core';
import { GAME_NAME } from '../../../brand';
import { EASE, tween } from '../motion';
import {
  EMPTY_OVERLAY, type BoardHandlers, type BoardRenderer, type OverlaySpec, type StaleCheck,
} from '../types';
import { buildBoardModel, disposeBoardModel } from './boardModel';
import { CameraRig, type ViewPreset } from './cameraRig';
import { RING_THICKNESS, arcPoint, cellToWorld, worldToCell, type Vec3 } from './layout';
import { createMaterials, disposeMaterials, type BoardMaterials } from './materials';
import { OverlayLayer } from './overlay';
import { PieceLayer } from './pieces';
import { beadTap } from '../../../platform/haptics';

/** Pointer travel (CSS px) above which a press counts as a camera drag, not a click. */
const CLICK_SLOP = 6;

/** Height above the board at which the sowing hand carries its beads. */
const HAND_Y = 0.5;

/** Timings (ms) of the bead animations. */
const TIMING = { lift: 170, hop: 135, drop: 150, place: 300, settle: 120 };

/** Options for creating the 3D board. */
export interface Board3DOptions {
  /** Called if the browser drops the WebGL context (GPU reset, too many tabs...). */
  onContextLost?: () => void;
}

/** Renders and animates the board in WebGL; see the module comment. */
export class Board3D implements BoardRenderer {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly rig: CameraRig;
  private readonly mats: BoardMaterials;
  private readonly board: Group;
  private readonly pieces: PieceLayer;
  private readonly overlay: OverlayLayer;
  private readonly raycaster = new Raycaster();
  private readonly surface = new Plane(new Vector3(0, 1, 0), -RING_THICKNESS / 2);
  private readonly resizeObserver: ResizeObserver;
  private frameQueued = false;
  private disposed = false;
  private pointerDown: { x: number; y: number } | null = null;
  private hoverArrow: number | null = null;
  private hoverQueued: PointerEvent | null = null;

  /**
   * Creates the renderer inside `container`, builds the scene and draws the
   * empty board once. `handlers` receives clicks exactly as from the SVG board.
   */
  constructor(private readonly container: HTMLElement, private readonly handlers: BoardHandlers, opts: Board3DOptions = {}) {
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    const canvas = this.renderer.domElement;
    canvas.className = 'board-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `${GAME_NAME} board in 3D. Switch to the simple board for a flat, screen-reader friendly view.`);
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      opts.onContextLost?.();
    });
    container.appendChild(canvas);

    this.rig = new CameraRig(canvas, () => this.requestRender());
    this.mats = createMaterials();
    this.board = buildBoardModel(this.mats);
    this.pieces = new PieceLayer(this.mats);
    this.overlay = new OverlayLayer(this.mats);
    this.setupLighting();
    this.scene.add(this.board, this.pieces.root, this.overlay.root);

    canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    canvas.addEventListener('pointerup', (e) => this.onPointerUp(e));
    canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
    canvas.addEventListener('pointerleave', () => this.clearHover());

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  }

  // ---------------------------------------------------------------- setup

  /**
   * Lights the scene: a soft room environment for reflections on the gold,
   * beads and varnish, a warm key light that casts bead shadows into the
   * cups, and a dim hemisphere fill.
   */
  private setupLighting(): void {
    const pmrem = new PMREMGenerator(this.renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = env.texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    const key = new DirectionalLight(new Color('#ffe8c8'), 2.6);
    key.position.set(-6, 9, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = key.shadow.camera.bottom = -6.5;
    key.shadow.camera.right = key.shadow.camera.top = 6.5;
    key.shadow.camera.near = 2;
    key.shadow.camera.far = 25;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.015;
    key.shadow.radius = 3;
    const fill = new HemisphereLight(new Color('#ffe9cc'), new Color('#1a0f08'), 0.35);
    this.scene.add(key, fill);
  }

  /** Matches the drawing buffer and camera to the container's current size. */
  private resize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.rig.resize(w, h);
    this.requestRender();
  }

  // ---------------------------------------------------------------- rendering

  /** Schedules one frame on the next animation frame (repeated calls collapse into one). */
  requestRender(): void {
    if (this.frameQueued || this.disposed) return;
    this.frameQueued = true;
    requestAnimationFrame(() => {
      this.frameQueued = false;
      if (this.disposed) return;
      this.renderer.render(this.scene, this.rig.camera);
    });
  }

  /** Draws `state`'s beads, badges and ownership marks. */
  renderPosition(state: GameState): void {
    this.pieces.render(state);
    this.requestRender();
  }

  /** Draws the highlights, selection, arrows and previews in `spec`. */
  renderOverlay(spec: OverlaySpec): void {
    this.overlay.render(spec);
    this.updateCursor();
    this.requestRender();
  }

  /** The current camera preset. */
  get view(): ViewPreset {
    return this.rig.view;
  }

  /** Glides the camera to the tilted or top-down preset. */
  setView(preset: ViewPreset): Promise<void> {
    return this.rig.moveTo(preset);
  }

  // ---------------------------------------------------------------- animation

  /** Drops the bead just placed on `cell` from above onto the ring, with a small bounce. */
  async animatePlace(next: GameState, cell: Cell, player: Player, isStale: StaleCheck): Promise<void> {
    this.renderOverlay(EMPTY_OVERLAY);
    const dropped = this.pieces.render(next, { cell, player });
    if (!dropped) return this.renderPosition(next);
    await tween(TIMING.place, EASE.land, (t) => {
      this.pieces.liftBead(dropped.index, (1 - t) * 1.6);
      this.requestRender();
    });
    beadTap();
    if (isStale()) return;
  }

  /**
   * Animates a sow like a hand at work: the mover's beads lift out of the
   * origin cup, then the hand hops along the line dropping one bead into
   * each cell. Stops early once `isStale()` turns true.
   */
  async animateSow(prev: GameState, move: SowMove, isStale: StaleCheck): Promise<void> {
    const me = prev.toMove;
    const count = prev.beads[move.from][me];
    const path = sowPath(move.from, move.dir, count) ?? [];
    const frame = cloneState(prev);
    frame.beads[move.from][me] = 0;
    this.renderOverlay(EMPTY_OVERLAY);
    this.pieces.render(frame);

    let handAt = this.handPoint(move.from);
    const start = { ...handAt, y: cellToWorld(move.from).y };
    await tween(TIMING.lift, EASE.out, (t) => {
      this.pieces.setHand(count, me, { ...handAt, y: start.y + (HAND_Y - start.y) * t });
      this.requestRender();
    });
    let remaining = count;
    let landing: Promise<void> = Promise.resolve();
    for (const cell of path) {
      if (isStale()) return this.endHand();
      const from = handAt;
      const to = this.handPoint(cell);
      await tween(TIMING.hop, EASE.inOut, (t) => {
        this.pieces.setHand(remaining, me, arcPoint(from, to, t, 0.22));
        this.requestRender();
      });
      handAt = to;
      remaining--;
      frame.beads[cell][me] += 1;
      frame.lastSower[cell] = me;
      this.pieces.setHand(remaining, me, handAt);
      landing = this.dropInto(frame, cell, me);
    }
    await landing;
    this.endHand();
    await tween(TIMING.settle, EASE.inOut, () => {});
  }

  /** Redraws `frame` and lets the newest bead of `player` in `cell` fall from the hand into place (a haptic tap as it lands). */
  private dropInto(frame: GameState, cell: Cell, player: Player): Promise<void> {
    const dropped = this.pieces.render(frame, { cell, player });
    if (!dropped) return Promise.resolve();
    const height = HAND_Y - dropped.rest.y;
    return tween(TIMING.drop, EASE.land, (t) => {
      this.pieces.liftBead(dropped.index, (1 - t) * height);
      this.requestRender();
    }).then(beadTap);
  }

  /** Where the sowing hand hovers above a cell. */
  private handPoint(cell: Cell): Vec3 {
    const p = cellToWorld(cell);
    return { x: p.x, y: HAND_Y, z: p.z };
  }

  /** Hides the sowing hand. */
  private endHand(): void {
    this.pieces.setHand(0, 0, { x: 0, y: 0, z: 0 });
    this.requestRender();
  }

  // ---------------------------------------------------------------- input

  /** Sets the ray from the camera through the pointer position. */
  private aim(e: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.rig.camera);
  }

  /** The enabled arrow under the pointer, or null. */
  private pickArrow(): number | null {
    const hit = this.raycaster.intersectObjects(this.overlay.clickableArrows(), false)[0];
    return hit ? (hit.object.userData.dir as number) : null;
  }

  /** The grid cell under the pointer, or null when it points at the margin or off the board. */
  private pickCell(): Cell | null {
    const p = this.raycaster.ray.intersectPlane(this.surface, new Vector3());
    return p ? worldToCell(p.x, p.z) : null;
  }

  /** Remembers where a press started so a drag (camera move) is not mistaken for a click. */
  private onPointerDown(e: PointerEvent): void {
    this.pointerDown = { x: e.clientX, y: e.clientY };
  }

  /** Turns a short press into a click on an arrow, a cell or the background. */
  private onPointerUp(e: PointerEvent): void {
    const down = this.pointerDown;
    this.pointerDown = null;
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK_SLOP) return;
    this.aim(e);
    const dir = this.pickArrow();
    if (dir !== null) {
      this.handlers.onArrowClick(dir, e.pointerType || 'mouse');
      return;
    }
    const cell = this.pickCell();
    if (cell !== null) this.handlers.onCellClick(cell);
    else this.handlers.onBackgroundClick();
  }

  /** Queues a hover update for the next frame (mouse and pen only; touch previews by tapping). */
  private onPointerMove(e: PointerEvent): void {
    if (e.pointerType === 'touch' || this.pointerDown) return;
    const pending = this.hoverQueued;
    this.hoverQueued = e;
    if (pending) return;
    requestAnimationFrame(() => {
      const ev = this.hoverQueued;
      this.hoverQueued = null;
      if (ev && !this.disposed) this.updateHover(ev);
    });
  }

  /** Updates arrow hover (sow preview) and the hovered-cell ring for the pointer position. */
  private updateHover(e: PointerEvent): void {
    this.aim(e);
    const dir = this.pickArrow();
    if (dir !== this.hoverArrow) {
      this.hoverArrow = dir;
      this.handlers.onArrowHover(dir);
    }
    if (this.overlay.setHover(dir === null ? this.pickCell() : null)) this.requestRender();
    this.updateCursor();
  }

  /** Clears hover state when the pointer leaves the canvas. */
  private clearHover(): void {
    if (this.hoverArrow !== null) {
      this.hoverArrow = null;
      this.handlers.onArrowHover(null);
    }
    if (this.overlay.setHover(null)) this.requestRender();
    this.updateCursor();
  }

  /** Shows a pointer cursor over anything clickable, a grab cursor elsewhere. */
  private updateCursor(): void {
    const clickable = this.hoverArrow !== null || this.overlay.hoverActive;
    this.renderer.domElement.style.cursor = clickable ? 'pointer' : 'grab';
  }

  // ---------------------------------------------------------------- teardown

  /** Stops rendering and frees every GPU resource; the canvas is removed. */
  dispose(): void {
    this.disposed = true;
    this.resizeObserver.disconnect();
    this.rig.dispose();
    disposeBoardModel(this.board);
    this.pieces.dispose();
    this.overlay.dispose();
    disposeMaterials(this.mats);
    this.scene.environment?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
