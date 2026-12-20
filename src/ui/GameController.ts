/**
 * Turn flow and history for the browser game. Holds the current immutable
 * GameState, the list of turn-start states used for undo, the move log, the
 * sow selection / preview, and runs the computer's turns. It translates
 * BoardView and Panel events into rules-engine calls and redraws both.
 *
 * In online mode the OnlineCoordinator (ui/online) owns the connection; this
 * controller only shows the game it is given (OnlineBoard), animates the
 * opponent's moves as they arrive, and reports the local player's moves.
 */
import {
  DIRECTIONS, RING_CELLS, applyMove, isLegal, isRing, legalMoves, legalSows, newGame, opponent, sowPath,
  type Cell, type GameState, type Move, type SowMove,
} from '../core';
import { readAuthRedirect } from '../online/authRedirect';
import { ONLINE_CONFIG, savedAccountName } from '../online/config';
import { sameMove } from '../shared/protocol';
import { requestAiMove, type AiLevel } from '../ai/client';
import type { OnlineBackend } from '../online/backend';
import type { Rewards, RewardsState } from './cosmetics/Rewards';
import { BoardSwitcher } from './board/BoardSwitcher';
import { EMPTY_OVERLAY, type ArrowSpec, type OverlaySpec } from './board/types';
import { sleep } from './dom';
import { EndBanner } from './EndBanner';
import { formatPass, formatSow, formatTurn, resultText } from './notation';
import { Panel } from './Panel';
import { OnlineCoordinator, type OnlineBoard, type OnlineSeat } from './online/OnlineCoordinator';
import { DEFAULT_SETTINGS, isComputer, type Settings } from './settings';
import { readSaved, writeSaved } from '../platform/storage';

/** One completed turn, as recorded for the log and the last-move marks. */
interface TurnRecord {
  lines: string[];
  place: Cell | null;
  from: Cell;
  path: Cell[];
}

/** Where the controller mounts its views. */
export interface ControllerHosts {
  /** The top bar (wordmark and account button). */
  header: HTMLElement;
  /** The square board area (both renderers and the end banner live here). */
  board: HTMLElement;
  /** Where the 3D / Simple switch and camera button go. */
  boardTools: HTMLElement;
  panel: HTMLElement;
}

/** Minimum time the computer appears to think before moving, so moves are followable. */
const AI_MIN_DELAY_MS = 380;

/** Saved-preference name for remembering the chosen mode (see ./storage). */
const SETTINGS_KEY = 'settings';

/**
 * How the game on the board counts towards computer-game rewards. A game
 * counts once, at the easiest level chosen at any point during it, and only
 * if it was played against the computer from start to finish with the same
 * side (so switching to hot seat, or to Easy, cannot earn a Hard win).
 */
interface BotTally {
  level: AiLevel;
  fair: boolean;
  reported: boolean;
}

/** Computer levels from easiest to hardest. */
const LEVEL_ORDER: readonly AiLevel[] = ['easy', 'medium', 'hard'];

/** The easier of two computer levels. */
function easier(a: AiLevel, b: AiLevel): AiLevel {
  return LEVEL_ORDER.indexOf(a) <= LEVEL_ORDER.indexOf(b) ? a : b;
}

/** Coordinates the board, panel, rules engine and AI for one browser session. */
export class GameController implements OnlineBoard {
  private readonly view: BoardSwitcher;
  private readonly panel: Panel;
  private readonly banner: EndBanner;
  private settings: Settings = loadSettings();
  /** The equipped flair and title last seen from the rewards ("flair|title"), or null when signed out. */
  private shownLook: string | null = null;
  /** How the current game counts towards computer-game rewards (reset with the board). */
  private botTally: BotTally = freshTally(this.settings);

  private state: GameState = newGame();
  /** State at the start of every turn played so far; the last one may equal `state`. */
  private turnStarts: GameState[] = [this.state];
  /** One record per completed turn; records[i] leads from turnStarts[i] to turnStarts[i + 1]. */
  private records: TurnRecord[] = [];
  /** Log lines handed to the panel; replaced (never mutated) whenever records change. */
  private logLines: string[][] = [];
  /** Ring cell the current player placed on this turn, for the log. */
  private placedThisTurn: Cell | null = null;
  /** Every half-move since the opening position; replaced (never mutated) on change. */
  private halfMoves: Move[] = [];
  /** halfMoves.length at each entry of turnStarts, so Undo can trim halfMoves too. */
  private turnStartCounts: number[] = [0];

  /** Created the first time online mode is chosen (keeps the online code off the start-up path). */
  private onlineCoordinator: OnlineCoordinator | null = null;
  /** The local player's seat while an online game is on the board, else null. */
  private online: OnlineSeat | null = null;
  /** The newest server move list that arrived while the board was busy animating. */
  private pendingSync: Move[] | null = null;

  private selected: Cell | null = null;
  private preview: number | null = null;

  /** True while an animation or computer turn owns the board. */
  private busy = false;
  /** True while the computer loop is running. */
  private aiRunning = false;
  /** True while waiting for the AI's reply. */
  private aiThinking = false;
  /** Bumped by New game / Undo / mode changes so in-flight async work knows it is stale. */
  private epoch = 0;

  /** Creates the views inside `hosts`, wires events and draws the opening position. */
  constructor(hosts: ControllerHosts, private readonly rewards: Rewards | null = null) {
    this.view = new BoardSwitcher(hosts.board, {
      onCellClick: (cell) => this.onCellClick(cell),
      onArrowClick: (dir, pointerType) => this.onArrowClick(dir, pointerType),
      onArrowHover: (dir) => this.onArrowHover(dir),
      onBackgroundClick: () => this.clearSelection(),
    }, hosts.boardTools);
    this.banner = new EndBanner(hosts.board, () => this.playAgain());
    this.panel = new Panel(hosts.header, hosts.panel, {
      onNewGame: () => this.newGame(),
      onUndo: () => this.undo(),
      onSettingsChange: (s) => this.changeSettings(s),
      onAccount: () => this.openAccount(),
    }, ONLINE_CONFIG !== null);
    this.panel.setAccount(savedAccountName());
    rewards?.subscribe((r) => this.onRewardsChange(r));
    window.addEventListener('keydown', (e) => this.onKey(e));
    // An invite link (?game=CODE) or a link from an account email (password
    // reset, confirm your email) opens online play straight away.
    const invite = new URLSearchParams(location.search).get('game');
    const fromEmail = readAuthRedirect(location.href) !== null;
    if (ONLINE_CONFIG && (invite || fromEmail) && this.settings.mode !== 'online') {
      this.settings = { ...this.settings, mode: 'online' };
      saveSettings(this.settings);
    }
    if (this.settings.mode === 'online') this.startOnline(invite);
    this.renderAll();
    void this.maybeRunAi();
  }

  // ---------------------------------------------------------------- queries

  /** True if a human may act on the board right now. */
  private get interactive(): boolean {
    if (this.busy || this.state.phase === 'over') return false;
    if (this.settings.mode === 'online') return this.online?.canPlay === true && this.online.side === this.state.toMove;
    return !isComputer(this.settings, this.state.toMove);
  }

  /** Cells the mover can sow from in the current state. */
  private sowOrigins(): Cell[] {
    return [...new Set(legalSows(this.state).map((m) => m.from))];
  }

  /**
   * Index in turnStarts that Undo would return to, or -1. Hot seat: the start
   * of the current turn (if mid-turn) or of the previous turn. Versus the
   * computer: the latest earlier turn start where the human was to move.
   */
  private undoTarget(): number {
    if (this.settings.mode === 'online') return -1;
    const last = this.turnStarts.length - 1;
    const atTurnStart = this.state === this.turnStarts[last];
    for (let j = atTurnStart ? last - 1 : last; j >= 0; j--) {
      if (this.settings.mode === 'hotseat' || this.turnStarts[j].toMove === this.settings.humanSide) return j;
    }
    return -1;
  }

  /** Builds the overlay for the current state, selection and preview. */
  private overlay(): OverlaySpec {
    const lastRec = this.records[this.records.length - 1];
    const base: OverlaySpec = {
      ...EMPTY_OVERLAY,
      lastPlace: this.placedThisTurn === null ? lastRec?.place ?? null : null,
      lastSow: lastRec ? { from: lastRec.from, path: lastRec.path } : null,
    };
    if (!this.interactive) return base;
    if (this.state.phase === 'place') return { ...base, targets: RING_CELLS };

    const origins = this.sowOrigins();
    if (this.selected === null) return { ...base, targets: origins };
    const from = this.selected;
    const legal = legalSows(this.state).filter((m) => m.from === from);
    const arrows: ArrowSpec[] = DIRECTIONS.map((d, dir) => ({
      dir,
      enabled: legal.some((m) => m.dir[0] === d[0] && m.dir[1] === d[1]),
    }));
    let ghost: OverlaySpec['ghost'] = null;
    if (this.preview !== null && arrows[this.preview].enabled) {
      const path = sowPath(from, DIRECTIONS[this.preview], this.state.beads[from][this.state.toMove]) ?? [];
      ghost = { path, player: this.state.toMove, dir: this.preview };
    }
    return { ...base, targets: origins.filter((c) => c !== from), selected: from, arrows, ghost };
  }

  // ---------------------------------------------------------------- rendering

  /** Redraws the position, the overlay and the side panel. */
  private renderAll(): void {
    this.view.renderPosition(this.state);
    this.view.renderOverlay(this.overlay());
    this.renderPanel();
  }

  /** Redraws only the side panel. */
  private renderPanel(): void {
    this.panel.render({
      state: this.state,
      settings: this.settings,
      log: this.logLines,
      canUndo: this.undoTarget() >= 0,
      aiThinking: this.aiThinking,
      online: this.settings.mode === 'online' ? this.online : null,
    });
  }

  // ---------------------------------------------------------------- board input

  /** Handles a click on a cell: place, select/deselect a sow origin, or clear the selection. */
  private onCellClick(cell: Cell): void {
    if (!this.interactive) return;
    if (this.state.phase === 'place') {
      if (isRing(cell)) void this.humanMove({ kind: 'place', cell });
      return;
    }
    if (this.selected === cell || !this.sowOrigins().includes(cell)) {
      this.clearSelection();
      return;
    }
    this.selected = cell;
    this.preview = null;
    this.view.renderOverlay(this.overlay());
  }

  /** Handles an arrow click: commits the sow (touch: the first tap only previews it). */
  private onArrowClick(dir: number, pointerType: string): void {
    if (!this.interactive || this.selected === null) return;
    if (pointerType === 'touch' && this.preview !== dir) {
      this.preview = dir;
      this.view.renderOverlay(this.overlay());
      return;
    }
    void this.humanMove({ kind: 'sow', from: this.selected, dir: DIRECTIONS[dir] });
  }

  /** Shows or hides the ghost preview for the hovered arrow. */
  private onArrowHover(dir: number | null): void {
    if (!this.interactive || this.preview === dir) return;
    this.preview = dir;
    this.view.renderOverlay(this.overlay());
  }

  /** Drops any sow selection and preview. */
  private clearSelection(): void {
    if (this.selected === null && this.preview === null) return;
    this.selected = null;
    this.preview = null;
    this.view.renderOverlay(this.overlay());
  }

  /** Keyboard shortcuts: Escape deselects, Ctrl/Cmd+Z undoes. */
  private onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') this.clearSelection();
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      this.undo();
    }
  }

  // ---------------------------------------------------------------- moves

  /**
   * Plays a human half-move, then lets the computer respond if it is its turn.
   * Online, the move is shown at once and sent to the server in the background.
   */
  private async humanMove(move: Move): Promise<void> {
    if (!isLegal(this.state, move)) return;
    const seq = this.halfMoves.length;
    const done = await this.play(move);
    if (!done) return;
    if (this.settings.mode === 'online') this.onlineCoordinator?.sendMove(move, seq);
    this.busy = false;
    this.renderAll();
    this.flushPendingSync();
    void this.maybeRunAi();
  }

  /**
   * Animates and commits one half-move. Leaves `busy` set; returns false if
   * the move went stale (New game / Undo) before it was committed.
   */
  private async play(move: Move): Promise<boolean> {
    const token = this.epoch;
    /** True once New game / Undo / a seat change has superseded this move. */
    const isStale = (): boolean => token !== this.epoch;
    const prev = this.state;
    const next = applyMove(prev, move);
    this.busy = true;
    this.selected = null;
    this.preview = null;
    if (move.kind === 'place') await this.view.animatePlace(next, move.cell, prev.toMove, isStale);
    else await this.view.animateSow(prev, move, isStale);
    if (isStale()) return false;
    this.commit(prev, move, next);
    return true;
  }

  /** Records a finished half-move: new state, log line, turn-start history, end banner. */
  private commit(prev: GameState, move: Move, next: GameState): void {
    this.state = next;
    this.halfMoves = [...this.halfMoves, move];
    if (move.kind === 'place') {
      this.placedThisTurn = move.cell;
      return;
    }
    this.records = [...this.records, this.recordTurn(prev, move, next)];
    this.logLines = this.records.map((r) => r.lines);
    this.turnStarts = [...this.turnStarts, next];
    this.turnStartCounts = [...this.turnStartCounts, this.halfMoves.length];
    this.placedThisTurn = null;
    if (next.result && !prev.result) {
      const text = resultText(next);
      this.banner.show(text.title, text.detail);
      this.reportBotGame(next);
    }
  }

  /** Counts a finished game against the computer towards rewards, once, if it played fair (see BotTally). */
  private reportBotGame(final: GameState): void {
    const tally = this.botTally;
    if (this.settings.mode !== 'ai' || !tally.fair || tally.reported || !final.result) return;
    tally.reported = true;
    void this.rewards?.botGameFinished(tally.level, final.result.winner === this.settings.humanSide);
  }

  /** Builds the log record for a turn ending with `move`, including any forced passes after it. */
  private recordTurn(prev: GameState, move: SowMove, next: GameState): TurnRecord {
    const me = prev.toMove;
    const count = prev.beads[move.from][me];
    const lines = [formatTurn(prev.turnsPlayed + 1, me, this.placedThisTurn, formatSow(move, count))];
    const skips = next.turnsPlayed - prev.turnsPlayed - 1;
    for (let i = 0; i < skips; i++) {
      lines.push(formatPass(prev.turnsPlayed + 2 + i, i % 2 === 0 ? opponent(me) : me));
    }
    return { lines, place: this.placedThisTurn, from: move.from, path: sowPath(move.from, move.dir, count) ?? [] };
  }

  // ---------------------------------------------------------------- computer

  /** True if the game is still on and the side to move is played by the computer. */
  private computerToMove(): boolean {
    return this.state.phase !== 'over' && isComputer(this.settings, this.state.toMove);
  }

  /** Runs computer half-moves for as long as it is the computer's turn. */
  private async maybeRunAi(): Promise<void> {
    if (this.busy || this.aiRunning || !this.computerToMove()) return;
    const token = this.epoch;
    this.aiRunning = true;
    this.busy = true;
    while (token === this.epoch && this.computerToMove()) {
      this.aiThinking = true;
      this.renderAll();
      const asked = this.state;
      const [move] = await Promise.all([this.askAi(asked), sleep(AI_MIN_DELAY_MS)]);
      if (token !== this.epoch) return;
      this.aiThinking = false;
      this.renderPanel();
      if (!(await this.play(move))) return;
    }
    this.aiRunning = false;
    this.aiThinking = false;
    this.busy = false;
    this.renderAll();
  }

  /** Asks the AI for a move, falling back to the first legal move if it fails or misbehaves. */
  private async askAi(state: GameState): Promise<Move> {
    try {
      const move = await requestAiMove(state, this.settings.level);
      if (isLegal(state, move)) return move;
      console.error('AI returned an illegal move; using a fallback.', move);
    } catch (err) {
      console.error('AI request failed; using a fallback.', err);
    }
    return legalMoves(state)[0];
  }

  // ---------------------------------------------------------------- commands

  /** Cancels any in-flight animation or AI turn by invalidating the current epoch. */
  private cancelPending(): void {
    this.epoch++;
    this.busy = false;
    this.aiRunning = false;
    this.aiThinking = false;
    this.selected = null;
    this.preview = null;
  }

  /** Clears the board and history back to the opening position (no redraw). */
  private resetBoard(): void {
    this.cancelPending();
    this.state = newGame();
    this.turnStarts = [this.state];
    this.turnStartCounts = [0];
    this.halfMoves = [];
    this.records = [];
    this.logLines = [];
    this.placedThisTurn = null;
    this.pendingSync = null;
    this.botTally = freshTally(this.settings);
    this.banner.hide();
  }

  /** Starts a fresh game with the current settings. Online, games are started from the online card instead. */
  newGame(): void {
    if (this.settings.mode === 'online') return;
    this.resetBoard();
    this.renderAll();
    void this.maybeRunAi();
  }

  /** The end banner's "Play again": a new local game, or back to the online lobby. */
  private playAgain(): void {
    if (this.settings.mode === 'online') this.onlineCoordinator?.backToLobby();
    else this.newGame();
  }

  /** Undoes back to the previous decision point (see undoTarget). */
  undo(): void {
    const j = this.undoTarget();
    if (j < 0) return;
    this.cancelPending();
    this.state = this.turnStarts[j];
    this.turnStarts = this.turnStarts.slice(0, j + 1);
    this.turnStartCounts = this.turnStartCounts.slice(0, j + 1);
    this.halfMoves = this.halfMoves.slice(0, this.turnStartCounts[j]);
    this.records = this.records.slice(0, j);
    this.logLines = this.records.map((r) => r.lines);
    this.placedThisTurn = null;
    this.banner.hide();
    this.renderAll();
    void this.maybeRunAi();
  }

  /**
   * Applies new settings. Changing who controls a side interrupts a running
   * computer turn; changing only the level takes effect on its next request.
   */
  private changeSettings(next: Settings): void {
    const prevMode = this.settings.mode;
    const seatsChanged = next.mode !== prevMode || next.humanSide !== this.settings.humanSide;
    if (seatsChanged || next.mode !== 'ai') this.botTally.fair = false;
    this.botTally.level = easier(this.botTally.level, next.level);
    this.settings = next;
    saveSettings(next);
    if (next.mode !== prevMode && (next.mode === 'online' || prevMode === 'online')) {
      // Entering or leaving online play starts from an empty board.
      if (prevMode === 'online') this.stopOnline();
      this.resetBoard();
      if (next.mode === 'online') this.startOnline(null);
    } else if (seatsChanged && this.aiRunning) {
      this.cancelPending();
    }
    this.renderAll();
    void this.maybeRunAi();
  }

  // ---------------------------------------------------------------- online (OnlineBoard)

  /** Opens the online card, creating the coordinator on first use; `inviteCode` joins a game from a link. */
  private startOnline(inviteCode: string | null): void {
    if (!ONLINE_CONFIG) return;
    this.onlineCoordinator ??= new OnlineCoordinator(ONLINE_CONFIG, this.panel.onlineHost, this.panel.leaderboardHost, this);
    this.onlineCoordinator.activate(inviteCode);
  }

  /** Closes the online card and stops following any online game. */
  private stopOnline(): void {
    this.onlineCoordinator?.deactivate();
    this.online = null;
  }

  /**
   * Shows an online game: who sits where, and its moves. New moves that
   * extend the board are animated; a list that disagrees with the board (or
   * `force`) reloads it instantly. A list that is only behind the board is
   * ignored: it is an older snapshot and the local move is still on its way.
   */
  showOnlineGame(seat: OnlineSeat, moves: Move[], force = false): void {
    if (this.settings.mode !== 'online') return;
    this.online = seat;
    this.syncMoves(moves, force);
  }

  /** Clears the board when the player leaves an online game (back to the lobby). */
  clearOnlineGame(): void {
    this.online = null;
    this.resetBoard();
    this.renderAll();
  }

  /**
   * Shows the equipped flair in the header and, when the player equips
   * something else, refreshes the online card that shows it too.
   */
  private onRewardsChange(r: RewardsState): void {
    const look = r.signedIn ? `${r.equipped.flair}|${r.equipped.title}` : null;
    this.panel.setAccountFlair(r.signedIn ? r.equipped.flair : null);
    if (this.shownLook !== null && look !== null && look !== this.shownLook) void this.onlineCoordinator?.profileChanged();
    this.shownLook = look;
  }

  /** Hands the online backend to the rewards, which reload (OnlineBoard). */
  rewardsMayHaveChanged(backend: OnlineBackend): void {
    if (!this.rewards) return;
    this.rewards.attach(backend);
    void this.rewards.onlineGameFinished();
  }

  /** Updates the header's account button (OnlineBoard). */
  showAccount(name: string | null, rating?: string): void {
    this.panel.setAccount(name, rating);
  }

  /** The top bar's page tabs go in this slot (see TabBar). */
  get navSlot(): HTMLElement {
    return this.panel.navSlot;
  }

  /**
   * The header's account button (and the Leaderboards tab's "Sign in to play
   * ranked"): switches to Online and brings the sign-in / lobby card into view.
   */
  openAccount(): void {
    if (this.settings.mode !== 'online') this.changeSettings({ ...this.settings, mode: 'online' });
    this.panel.onlineHost.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /** Shows the end banner, e.g. for a resignation, which the rules engine does not know about. */
  showResult(title: string, detail: string): void {
    this.banner.show(title, detail);
  }

  /** Brings the board in line with `moves` (see showOnlineGame). */
  private syncMoves(moves: Move[], force: boolean): void {
    if (this.busy && !force) {
      this.pendingSync = moves;
      return;
    }
    const local = this.halfMoves;
    const shared = Math.min(local.length, moves.length);
    let agree = true;
    for (let i = 0; i < shared; i++) {
      if (!sameMove(local[i], moves[i])) {
        agree = false;
        break;
      }
    }
    if (!agree || (force && moves.length !== local.length)) this.loadMoves(moves);
    else if (moves.length > local.length) void this.animateMoves(moves.slice(local.length));
    else this.renderAll();
  }

  /** Applies a sync that was held back while the board was busy. */
  private flushPendingSync(): void {
    const moves = this.pendingSync;
    if (moves === null || this.busy) return;
    this.pendingSync = null;
    this.syncMoves(moves, false);
  }

  /** Animates the opponent's new half-moves one by one. */
  private async animateMoves(extra: Move[]): Promise<void> {
    for (const move of extra) {
      if (!isLegal(this.state, move)) {
        console.error('Server sent a move that is illegal here; reloading the game.', move);
        this.loadMoves([...this.halfMoves, ...extra]);
        return;
      }
      if (!(await this.play(move))) return;
    }
    this.busy = false;
    this.renderAll();
    this.flushPendingSync();
  }

  /** Replays `moves` from the opening position without animation (joining or resyncing a game). */
  private loadMoves(moves: Move[]): void {
    this.resetBoard();
    for (const move of moves) {
      if (!isLegal(this.state, move)) {
        console.error('Stopped loading an online game at an illegal move.', move);
        break;
      }
      this.commit(this.state, move, applyMove(this.state, move));
    }
    this.renderAll();
  }
}

/** Reads saved settings from localStorage, falling back to the defaults. */
function loadSettings(): Settings {
  try {
    const raw = readSaved(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const s = JSON.parse(raw) as Partial<Settings>;
    return {
      mode: s.mode === 'hotseat' || (s.mode === 'online' && ONLINE_CONFIG) ? s.mode : 'ai',
      humanSide: s.humanSide === 1 ? 1 : 0,
      level: s.level === 'easy' || s.level === 'hard' ? s.level : 'medium',
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Saves settings to localStorage (ignored if storage is unavailable). */
function saveSettings(s: Settings): void {
  writeSaved(SETTINGS_KEY, JSON.stringify(s));
}

/** A new game's reward tally: fair if it starts against the computer. */
function freshTally(settings: Settings): BotTally {
  return { level: settings.level, fair: settings.mode === 'ai', reported: false };
}
