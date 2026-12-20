/**
 * Chooses and swaps between the two board renderers.
 *
 * The flat SVG board is created immediately, so the game is playable on the
 * very first paint. If the player wants the 3D board (the default when WebGL
 * works) the Three.js code is fetched in the background as a separate chunk,
 * built off-screen, and cross-faded in once its first frame is drawn. If
 * WebGL is missing, fails to start, or loses its context later, the switcher
 * quietly falls back to the flat board.
 *
 * It implements BoardRenderer itself and forwards every call to whichever
 * board is showing, remembering the latest position and overlay so a newly
 * shown board can catch up instantly.
 */
import type { Cell, GameState, Player, SowMove } from '../../core';
import { readSaved, writeSaved } from '../../platform/storage';
import { animateEl } from './motion';
import { BoardView } from './svg/BoardView';
import type { Board3D } from './three/Board3D';
import type { ViewPreset } from './three/cameraRig';
import {
  EMPTY_OVERLAY, type BoardHandlers, type BoardRenderer, type OverlaySpec, type StaleCheck,
} from './types';
import { ViewToolbar } from './ViewToolbar';

/** Which board is wanted. */
export type BoardMode = '3d' | 'flat';

/** Saved-preference name for the preferred board (see ../storage). */
const MODE_KEY = 'board';

/** True if this browser can create a WebGL2 (or WebGL1) context. */
export function webglAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

/** Owns both boards and the view toolbar; see the module comment. */
export class BoardSwitcher implements BoardRenderer {
  private readonly flat: BoardView;
  private readonly flatLayer: HTMLElement;
  private readonly threeLayer: HTMLElement;
  private readonly toolbar: ViewToolbar;
  private three: Board3D | null = null;
  private loading: Promise<void> | null = null;
  private mode: BoardMode;
  private readonly canUse3d = webglAvailable();
  private lastState: GameState | null = null;
  private lastOverlay: OverlaySpec = EMPTY_OVERLAY;

  /**
   * Builds the flat board inside `board` straight away, the toolbar inside
   * `toolbarHost`, and starts loading the 3D board if it is wanted.
   */
  constructor(board: HTMLElement, private readonly handlers: BoardHandlers, toolbarHost: HTMLElement) {
    this.flatLayer = layer('board-layer');
    this.threeLayer = layer('board-layer board-layer-3d');
    this.threeLayer.hidden = true;
    board.append(this.flatLayer, this.threeLayer);
    this.flat = new BoardView(this.flatLayer, handlers);

    this.mode = this.canUse3d ? loadMode() : 'flat';
    this.toolbar = new ViewToolbar(toolbarHost, {
      onMode: (m) => void this.setMode(m),
      onToggleView: () => void this.toggleView(),
    });
    this.syncToolbar();
    if (this.mode === '3d') whenIdle(() => void this.show3d());
  }

  /** The renderer currently on screen. */
  private get active(): BoardRenderer {
    return this.mode === '3d' && this.three ? this.three : this.flat;
  }

  // ---------------------------------------------------------------- BoardRenderer

  /** Remembers `state` and draws it on the visible board. */
  renderPosition(state: GameState): void {
    this.lastState = state;
    this.active.renderPosition(state);
  }

  /** Remembers `spec` and draws it on the visible board. */
  renderOverlay(spec: OverlaySpec): void {
    this.lastOverlay = spec;
    this.active.renderOverlay(spec);
  }

  /** Plays the sow animation on the visible board. */
  animateSow(prev: GameState, move: SowMove, isStale: StaleCheck): Promise<void> {
    this.lastOverlay = EMPTY_OVERLAY;
    return this.active.animateSow(prev, move, isStale);
  }

  /** Plays the placement animation on the visible board. */
  animatePlace(next: GameState, cell: Cell, player: Player, isStale: StaleCheck): Promise<void> {
    this.lastState = next;
    this.lastOverlay = EMPTY_OVERLAY;
    return this.active.animatePlace(next, cell, player, isStale);
  }

  // ---------------------------------------------------------------- switching

  /** Switches to `mode`, saving the choice for next time. */
  async setMode(mode: BoardMode): Promise<void> {
    if (mode === '3d' && !this.canUse3d) return;
    this.mode = mode;
    saveMode(mode);
    if (mode === '3d') await this.show3d();
    else this.showFlat();
  }

  /** Toggles the 3D camera between the tilted and the top-down view. */
  private async toggleView(): Promise<void> {
    if (!this.three || this.mode !== '3d') return;
    const next: ViewPreset = this.three.view === 'top' ? 'tilt' : 'top';
    this.syncToolbar(next);
    await this.three.setView(next);
  }

  /** Loads the 3D board if needed, brings it up to date and fades it in over the flat board. */
  private async show3d(): Promise<void> {
    if (!this.three) {
      this.loading ??= this.load3d();
      await this.loading;
    }
    if (!this.three || this.mode !== '3d') return;
    this.catchUp(this.three);
    if (this.flatLayer.hidden) return;
    this.threeLayer.hidden = false;
    await nextFrames(2);
    if (this.mode !== '3d') return;
    await animateEl(this.threeLayer, { opacity: [0, 1] }, { duration: 0.45 });
    this.threeLayer.style.opacity = '1';
    if (this.mode === '3d') this.flatLayer.hidden = true;
    this.syncToolbar();
  }

  /** Shows the flat board (instantly) and hides the 3D one, which stays loaded but idle. */
  private showFlat(): void {
    this.catchUp(this.flat);
    this.flatLayer.hidden = false;
    this.threeLayer.hidden = true;
    this.syncToolbar();
  }

  /**
   * Fetches the Three.js chunk and builds the 3D board. On any failure it
   * records the flat board as the mode and tells the player why.
   */
  private async load3d(): Promise<void> {
    this.toolbar.setStatus('Loading 3D board…');
    try {
      const { Board3D } = await import('./three/Board3D');
      // Build it visible but transparent, so it measures its real size and
      // draws its first frame before the cross-fade starts.
      this.threeLayer.style.opacity = '0';
      this.threeLayer.hidden = false;
      this.three = new Board3D(this.threeLayer, this.handlers, { onContextLost: () => this.fallBack('The 3D board was reset by the browser.') });
      this.toolbar.setStatus(null);
    } catch (err) {
      console.error('3D board failed to start; using the simple board.', err);
      this.fallBack('3D is not available on this device.');
    }
  }

  /** Drops back to the flat board after a 3D failure and shows a short note. */
  private fallBack(reason: string): void {
    this.three?.dispose();
    this.three = null;
    this.loading = null;
    this.mode = 'flat';
    this.showFlat();
    this.toolbar.setStatus(reason);
  }

  /** Draws the latest remembered position and overlay on `board`. */
  private catchUp(board: BoardRenderer): void {
    if (this.lastState) board.renderPosition(this.lastState);
    board.renderOverlay(this.lastOverlay);
  }

  /** Updates the toolbar buttons to the current mode and camera preset. */
  private syncToolbar(view: ViewPreset | undefined = this.three?.view): void {
    this.toolbar.render({ mode: this.mode, can3d: this.canUse3d, view: view ?? 'tilt', ready: this.three !== null });
  }
}

/** Creates an absolutely positioned layer that fills the board area. */
function layer(className: string): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  return el;
}

/** Runs `fn` once the browser is idle (or after a short delay where requestIdleCallback is missing). */
function whenIdle(fn: () => void): void {
  if ('requestIdleCallback' in window) window.requestIdleCallback(fn, { timeout: 1200 });
  else setTimeout(fn, 200);
}

/** Resolves after `n` animation frames, so a freshly built canvas has drawn before it is shown. */
function nextFrames(n: number): Promise<void> {
  return new Promise((resolve) => {
    /** Counts down one frame at a time. */
    const step = (left: number): void => {
      if (left === 0) resolve();
      else requestAnimationFrame(() => step(left - 1));
    };
    step(n);
  });
}

/** Reads the saved board preference (3D unless the player chose the flat board). */
function loadMode(): BoardMode {
  return readSaved(MODE_KEY) === 'flat' ? 'flat' : '3d';
}

/** Saves the board preference (ignored if storage is unavailable). */
function saveMode(mode: BoardMode): void {
  writeSaved(MODE_KEY, mode);
}
