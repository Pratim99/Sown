/**
 * The record of one local game: the current position, the state at the
 * start of every turn (for Undo), every half-move played, and the move log.
 * Pure TypeScript with no DOM, so the turn bookkeeping and Undo rules are
 * unit tested (tests/game.test.ts); GameController draws what it holds.
 */
import {
  newGame, opponent, sowPath,
  type Cell, type GameState, type Move, type Player, type SowMove,
} from '../core';
import { formatPass, formatSow, formatTurn } from './notation';
import type { GameMode } from './settings';

/** One completed turn, as recorded for the log and the last-move marks. */
export interface TurnRecord {
  /** The log lines for the turn, plus one per forced pass after it. */
  lines: string[];
  /** The ring cell placed on this turn, or null when the supply was empty. */
  place: Cell | null;
  /** The cell sown from, and the cells the beads landed on. */
  from: Cell;
  path: Cell[];
}

/** Turn-by-turn history of a game, with Undo. Every list is replaced, never mutated, on change. */
export class GameHistory {
  /** The position on the board. */
  state: GameState = newGame();
  /** State at the start of every turn played so far; the last one may equal `state`. */
  turnStarts: GameState[] = [this.state];
  /** One record per completed turn; records[i] leads from turnStarts[i] to turnStarts[i + 1]. */
  records: TurnRecord[] = [];
  /** The log lines of every record, for the panel. */
  logLines: string[][] = [];
  /** Ring cell the current player placed on this turn, for the log. */
  placedThisTurn: Cell | null = null;
  /** Every half-move since the opening position. */
  halfMoves: Move[] = [];
  /** halfMoves.length at each entry of turnStarts, so Undo can trim halfMoves too. */
  private turnStartCounts: number[] = [0];

  /** Goes back to the opening position. */
  reset(): void {
    this.state = newGame();
    this.turnStarts = [this.state];
    this.turnStartCounts = [0];
    this.halfMoves = [];
    this.records = [];
    this.logLines = [];
    this.placedThisTurn = null;
  }

  /** The last completed turn, if any. */
  get lastRecord(): TurnRecord | undefined {
    return this.records[this.records.length - 1];
  }

  /**
   * Records a half-move that led from the current state to `next` (which the
   * caller computed with applyMove). Returns true if this move ended the game.
   */
  commit(move: Move, next: GameState): boolean {
    const prev = this.state;
    this.state = next;
    this.halfMoves = [...this.halfMoves, move];
    if (move.kind === 'place') {
      this.placedThisTurn = move.cell;
      return false;
    }
    this.records = [...this.records, this.recordTurn(prev, move, next)];
    this.logLines = this.records.map((r) => r.lines);
    this.turnStarts = [...this.turnStarts, next];
    this.turnStartCounts = [...this.turnStartCounts, this.halfMoves.length];
    this.placedThisTurn = null;
    return next.result !== null && prev.result === null;
  }

  /**
   * Index in turnStarts that Undo would return to, or -1. Hot seat: the start
   * of the current turn (if mid-turn) or of the previous turn. Versus the
   * computer: the latest earlier turn start where the human (`humanSide`) was
   * to move. Online games cannot be undone.
   */
  undoTarget(mode: GameMode, humanSide: Player): number {
    if (mode === 'online') return -1;
    const last = this.turnStarts.length - 1;
    const atTurnStart = this.state === this.turnStarts[last];
    for (let j = atTurnStart ? last - 1 : last; j >= 0; j--) {
      if (mode === 'hotseat' || this.turnStarts[j].toMove === humanSide) return j;
    }
    return -1;
  }

  /** Returns to the start of turn `j` (an index from undoTarget), dropping everything after it. */
  undoTo(j: number): void {
    this.state = this.turnStarts[j];
    this.turnStarts = this.turnStarts.slice(0, j + 1);
    this.turnStartCounts = this.turnStartCounts.slice(0, j + 1);
    this.halfMoves = this.halfMoves.slice(0, this.turnStartCounts[j]);
    this.records = this.records.slice(0, j);
    this.logLines = this.records.map((r) => r.lines);
    this.placedThisTurn = null;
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
}
