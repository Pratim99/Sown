/**
 * The game's chrome: the top bar (wordmark, tagline and account button) and
 * the side panel: whose turn and which step, a turn progress bar, per-player
 * supply / wells / squares, buttons, mode selector, move log and the
 * collapsible "How to play" rules. The panel also provides two empty slots,
 * filled by the online coordinator: the online card and the leaderboard.
 * Builds its DOM once and updates text and classes on each render; user
 * actions go out through PanelHandlers.
 *
 * Styling is Tailwind utilities plus the shared components in
 * styles/main.css (card, btn, seg, select). Small Motion animations mark
 * changes: a captured well's segment pops, the status line fades to its new
 * text, and new log lines slide in.
 */
import {
  PLAYER_NAMES, squaresOwned, wellsOwned, type GameState, type Player,
} from '../core';
import type { AiLevel } from '../ai/client';
import { GAME_TAGLINE } from '../brand';
import { animateEl } from './board/motion';
import { createWordmark } from './Wordmark';
import { flairBadge } from './cosmetics/badges';
import { clearChildren, htmlEl, svgEl } from './dom';
import { stepText, turnCounter } from '../game/notation';
import type { OnlineSeat } from './online/OnlineCoordinator';
import { isComputer, type GameMode, type Settings } from '../game/settings';

/** Everything the panel needs to draw itself. */
export interface PanelModel {
  state: GameState;
  settings: Settings;
  /** One entry per completed turn; an entry may hold extra lines (passes). */
  log: readonly (readonly string[])[];
  canUndo: boolean;
  aiThinking: boolean;
  /** The local player's seat in the online game on the board, or null when not playing online. */
  online: OnlineSeat | null;
}

/** Actions the panel can request. */
export interface PanelHandlers {
  onNewGame(): void;
  onUndo(): void;
  onSettingsChange(settings: Settings): void;
  /** The account button in the header was pressed (sign in, or open your online lobby). */
  onAccount(): void;
}

/** DOM handles for one player's score card. */
interface PlayerCard {
  root: HTMLElement;
  tag: HTMLElement;
  supply: HTMLElement;
  wells: HTMLElement;
  /** The "/ 5" after the wells count. */
  wellsGoal: HTMLElement;
  /** One segment per well needed to win; filled segments are owned wells. */
  wellPips: HTMLElement[];
  squares: HTMLElement;
  /** Wells owned at the last render (-1 before the first), to animate changes. */
  owned: number;
}

/** The rules summary shown inside the "How to play" disclosure. */
const RULES_HTML = `
  <p><strong>Goal.</strong> Own <strong>5 of the 8 wells</strong> (the enamel cups with gold rims) at the end of your turn.</p>
  <p><strong>Board.</strong> An 8&times;8 field of cups, framed by a 36-cell blue <em>entry ring</em>.
     Dark moves first; each player starts with 28 beads.</p>
  <p><strong>Each turn</strong></p>
  <ol class="list-decimal pl-5">
    <li><strong>Place</strong> one bead from your supply on any ring cell (skipped once your supply is empty).</li>
    <li><strong>Sow</strong>: choose a cell holding at least one of your beads. Lift <em>all</em> your beads there
      (your opponent's stay) and drop one per cell in a straight line, in any of 8 directions.
      The whole line must fit on the board. (You may not place a bead where you then could not sow.)</li>
  </ol>
  <p><strong>Ownership.</strong> A square belongs to whoever has strictly more beads on it.
     A tied well belongs to the last player who sowed onto it (shown by a dashed halo and an <em>=</em> mark).
     Ring cells never count.</p>
  <p><strong>Long games.</strong> After all 28 beads each are placed, 10 sow-only rounds follow. Then most squares wins,
     then most beads on your own squares; otherwise it is a draw.</p>
  <p><strong>Controls.</strong> Click a glowing cell. To sow, select a cell, hover an arrow to preview, click to commit
     (on touch: tap once to preview, again to commit). <kbd>Esc</kbd> deselects, <kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes.</p>
`;

/** Path data for the small line icons (24 x 24 grid, drawn as strokes). */
const ICON_NEW = 'M12 5v14M5 12h14';
const ICON_UNDO = 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11';
const ICON_CHEVRON = 'm6 9 6 6 6-6';
const ICON_USER = 'M20 21a8 8 0 0 0-16 0M12 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8z';

/** Builds a decorative 16 px stroke icon from SVG path data. */
function icon(d: string): SVGSVGElement {
  const svg = svgEl('svg', {
    viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'size-4 flex-none',
  });
  svgEl('path', { d }, svg);
  return svg;
}

/** Renders and updates the top bar and side panel. */
export class Panel {
  private readonly statusDot: HTMLElement;
  private readonly statusText: HTMLElement;
  private readonly thinking: HTMLElement;
  private readonly turnMain: HTMLElement;
  private readonly turnSub: HTMLElement;
  /** Fill of the turn progress bar (width = share of the turn limit played). */
  private readonly turnBar: HTMLElement;
  private readonly cards: [PlayerCard, PlayerCard];
  private readonly undoBtn: HTMLButtonElement;
  private readonly localButtons: HTMLElement;
  /** Header button showing who is signed in ("Sign in to play online" when nobody is); null without online play. */
  private readonly accountBtn: HTMLButtonElement | null;
  /** Empty slot in the top bar, between the wordmark and the account button, for the page tabs (see TabBar). */
  readonly navSlot: HTMLElement;
  /** Empty container the online coordinator fills with its card (hidden outside online mode). */
  readonly onlineHost: HTMLElement;
  /** Empty container the online coordinator fills with the leaderboard (hidden outside online mode). */
  readonly leaderboardHost: HTMLElement;
  private readonly modeButtons: Partial<Record<GameMode, HTMLButtonElement>>;
  private readonly aiOptions: HTMLElement;
  private readonly sideSelect: HTMLSelectElement;
  private readonly levelSelect: HTMLSelectElement;
  private readonly logList: HTMLOListElement;
  private settings: Settings | null = null;
  /** The account shown on the header button (kept so a flair change can redraw it). */
  private account: { name: string | null; rating?: string } = { name: null };
  /** The signed-in player's equipped flair (an item id), drawn beside their name in the header. */
  private accountFlair: string | null = null;
  private lastLog: PanelModel['log'] | null = null;

  /**
   * Builds the top bar inside `header` and the panel inside `root`, and hooks
   * up their controls. `onlineAvailable` adds the "Online" mode and the
   * account button (only when this build has an online backend).
   */
  constructor(header: HTMLElement, root: HTMLElement, private readonly handlers: PanelHandlers, onlineAvailable = false) {
    clearChildren(header);
    clearChildren(root);
    this.accountBtn = onlineAvailable ? htmlEl('button', { type: 'button', class: 'btn-ghost' }) : null;
    this.accountBtn?.addEventListener('click', () => this.handlers.onAccount());
    this.setAccount(null);
    // On phones the tabs drop to their own full-width row under the wordmark and account button.
    this.navSlot = htmlEl('div', {
      class: 'flex min-w-0 flex-1 justify-center empty:hidden max-sm:order-last max-sm:flex-none max-sm:basis-full '
        + 'max-sm:[&>.seg]:w-full max-sm:[&>.seg>button]:flex-1',
    });
    header.append(
      htmlEl('div', { class: 'flex min-w-0 items-center gap-4' }, [
        htmlEl('h1', { class: 'm-0 flex' }, [createWordmark()]),
        // The tagline needs room beside the three page tabs, so it shows on wide screens only.
        htmlEl('p', { class: 'hidden truncate border-l border-line pl-4 text-sm text-ink-faint lg:block' }, [GAME_TAGLINE]),
      ]),
      this.navSlot,
      ...(this.accountBtn ? [this.accountBtn] : []),
    );

    this.statusDot = htmlEl('span', { class: 'inline-block size-5 flex-none rounded-full shadow-[0_2px_4px_rgb(0_0_0/0.5)]' });
    this.statusText = htmlEl('span', { class: 'font-medium leading-snug' });
    this.thinking = htmlEl('span', { class: 'mt-2 flex items-center gap-2 text-sm text-ink-dim', hidden: '' }, [
      htmlEl('span', { class: 'size-1.5 animate-ping rounded-full bg-gold motion-reduce:animate-none' }),
      'Computer is thinking…',
    ]);
    this.turnMain = htmlEl('span', { class: 'font-medium text-ink-dim tabular-nums' });
    this.turnSub = htmlEl('span', { class: 'truncate text-right text-ink-faint' });
    this.turnBar = htmlEl('span', { class: 'block h-full rounded-full bg-gold transition-[width] duration-500 ease-out' });
    root.append(htmlEl('section', { class: 'card', 'aria-live': 'polite' }, [
      htmlEl('div', { class: 'flex items-center gap-3 text-[1.02rem]' }, [this.statusDot, this.statusText]),
      this.thinking,
      htmlEl('div', { class: 'mt-4 flex items-baseline justify-between gap-3 text-xs' }, [this.turnMain, this.turnSub]),
      htmlEl('div', { class: 'mt-2 h-1 overflow-hidden rounded-full bg-white/8', 'aria-hidden': 'true' }, [this.turnBar]),
    ]));

    this.cards = [this.buildPlayerCard(0), this.buildPlayerCard(1)];
    root.append(htmlEl('section', { class: 'grid grid-cols-2 gap-3' }, [this.cards[0].root, this.cards[1].root]));

    const newBtn = htmlEl('button', { type: 'button', class: 'btn btn-gold flex-1' }, [icon(ICON_NEW), 'New game']);
    newBtn.addEventListener('click', () => this.handlers.onNewGame());
    this.undoBtn = htmlEl('button', { type: 'button', class: 'btn flex-1', title: 'Undo (Ctrl+Z)' }, [icon(ICON_UNDO), 'Undo']);
    this.undoBtn.addEventListener('click', () => this.handlers.onUndo());
    this.localButtons = htmlEl('div', { class: 'flex gap-3' }, [newBtn, this.undoBtn]);
    root.append(this.localButtons);

    this.modeButtons = {
      hotseat: this.buildModeButton('hotseat', '2 players'),
      ai: this.buildModeButton('ai', 'vs Computer'),
      ...(onlineAvailable ? { online: this.buildModeButton('online', 'Online') } : {}),
    };
    this.sideSelect = this.buildSelect('side', [['0', 'Dark (moves first)'], ['1', 'Light']]);
    this.levelSelect = this.buildSelect('level', [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']]);
    this.sideSelect.addEventListener('change', () => this.emitSettings({ humanSide: Number(this.sideSelect.value) as Player }));
    this.levelSelect.addEventListener('change', () => this.emitSettings({ level: this.levelSelect.value as AiLevel }));
    this.aiOptions = htmlEl('div', { class: 'mt-4 grid grid-cols-[1.4fr_1fr] gap-3' }, [
      htmlEl('label', { class: 'field-label' }, ['You play', this.sideSelect]),
      htmlEl('label', { class: 'field-label' }, ['Level', this.levelSelect]),
    ]);
    root.append(htmlEl('section', { class: 'card' }, [
      htmlEl('div', { class: 'seg flex w-full', role: 'group', 'aria-label': 'Game mode' }, Object.values(this.modeButtons)),
      this.aiOptions,
    ]));

    this.onlineHost = htmlEl('section', { class: 'card', 'aria-label': 'Online play', hidden: '' });
    this.leaderboardHost = htmlEl('section', { class: 'card', 'aria-label': 'Leaderboard', hidden: '' });
    root.append(this.onlineHost);

    this.logList = htmlEl('ol', { class: 'm-0 list-none space-y-0.5 p-0 text-[0.84rem] leading-relaxed tabular-nums' });
    root.append(htmlEl('section', { class: 'card' }, [
      htmlEl('h2', { class: 'card-title' }, ['Move log']),
      htmlEl('div', { class: 'scroll-thin max-h-44 overflow-y-auto' }, [this.logList]),
    ]));

    const rules = htmlEl('div', {
      class: 'mt-3 space-y-2.5 text-[0.86rem] leading-relaxed text-ink-dim [&_kbd]:rounded-md [&_kbd]:border [&_kbd]:border-line '
        + '[&_kbd]:bg-raised [&_kbd]:px-1.5 [&_kbd]:py-px [&_kbd]:font-sans [&_kbd]:text-[0.78em] [&_strong]:font-semibold [&_strong]:text-ink',
    });
    rules.innerHTML = RULES_HTML;
    const chevron = icon(ICON_CHEVRON);
    chevron.classList.add('ml-auto', 'transition-transform', 'duration-200', 'group-open:rotate-180');
    const summary = htmlEl('summary', {
      class: 'flex cursor-pointer list-none items-center text-[0.8rem] font-semibold tracking-wide text-ink-dim hover:text-ink '
        + '[&::-webkit-details-marker]:hidden',
    }, ['How to play', chevron]);
    root.append(htmlEl('details', { class: 'card group' }, [summary, rules]));
    root.append(this.leaderboardHost);
    // The stores require the privacy policy to be reachable from inside the app; the page is
    // bundled with the game (public/privacy.html), so it opens offline in the app too.
    root.append(htmlEl('footer', { class: 'px-1 pb-2 text-xs text-ink-faint' }, [
      htmlEl('a', { href: './privacy.html', class: 'underline-offset-2 hover:text-ink hover:underline' }, ['Privacy policy']),
    ]));
  }

  /** Creates the score card for one player: name and seat tag, three stats, and a wells-to-win bar. */
  private buildPlayerCard(p: Player): PlayerCard {
    const tag = htmlEl('span', { class: 'ml-auto truncate rounded-full bg-white/6 px-2 py-0.5 text-[0.68rem] font-medium text-ink-dim empty:hidden' });
    const supply = htmlEl('span');
    const wells = htmlEl('span');
    const wellsGoal = htmlEl('span', { class: 'text-sm font-normal text-ink-faint' });
    const squares = htmlEl('span');
    const wellPips = Array.from({ length: 5 }, () => htmlEl('span', { class: 'pip h-1 flex-1 rounded-full' }));
    /** One stat: a small label over a large number. */
    const stat = (label: string, ...value: HTMLElement[]) => htmlEl('div', { class: 'flex flex-col gap-0.5' }, [
      htmlEl('dt', { class: 'text-[0.7rem] text-ink-faint' }, [label]),
      htmlEl('dd', { class: 'm-0 text-lg font-semibold tabular-nums text-ink' }, value),
    ]);
    const root = htmlEl('div', { class: 'card px-3.5 py-3 transition-[box-shadow,border-color] duration-300' }, [
      htmlEl('div', { class: 'flex min-w-0 items-center gap-2 text-[0.95rem] font-semibold' }, [
        htmlEl('span', { class: `inline-block size-4 flex-none rounded-full bead-${p}` }), PLAYER_NAMES[p], tag,
      ]),
      htmlEl('dl', { class: 'mt-3 grid grid-cols-3 gap-1' }, [
        stat('Supply', supply), stat('Wells', wells, wellsGoal), stat('Squares', squares),
      ]),
      htmlEl('div', { class: 'mt-2.5 flex gap-1', title: 'Wells held toward the win' }, wellPips),
    ]);
    return { root, tag, supply, wells, wellsGoal, wellPips, squares, owned: -1 };
  }

  /** Creates one button of the game-mode segmented control. */
  private buildModeButton(mode: GameMode, label: string): HTMLButtonElement {
    const btn = htmlEl('button', { type: 'button' }, [label]);
    btn.addEventListener('click', () => this.emitSettings({ mode }));
    return btn;
  }

  /** Creates a <select> with the given [value, label] options. */
  private buildSelect(name: string, options: [string, string][]): HTMLSelectElement {
    const sel = htmlEl('select', { name, class: 'select' });
    for (const [value, label] of options) sel.append(htmlEl('option', { value }, [label]));
    return sel;
  }
  /** Merges `patch` into the current settings and reports the result. */
  private emitSettings(patch: Partial<Settings>): void {
    if (!this.settings) return;
    this.handlers.onSettingsChange({ ...this.settings, ...patch });
  }

  /** Updates every part of the panel from `model`. */
  render(model: PanelModel): void {
    const { state, settings } = model;
    this.settings = settings;
    const over = state.phase === 'over' || model.online?.ended === true;

    this.statusDot.classList.toggle('bead-0', state.toMove === 0);
    this.statusDot.classList.toggle('bead-1', state.toMove === 1);
    this.statusDot.hidden = over;
    const doing = state.phase === 'place' ? 'placing' : 'sowing';
    const online = model.online;
    if (settings.mode === 'online' && !online) this.setStatus('Online — start or join a game');
    else if (online && !over && online.side !== state.toMove) {
      const name = online.names[state.toMove];
      this.setStatus(name ? `${name} (${PLAYER_NAMES[state.toMove]}) — ${doing}` : 'Waiting for an opponent to join');
    } else if (!over && isComputer(settings, state.toMove)) this.setStatus(`${PLAYER_NAMES[state.toMove]} (computer) — ${doing}`);
    else if (over) this.setStatus('Game over');
    else this.setStatus(online?.side === state.toMove ? `Your turn: ${stepText(state)}` : stepText(state));
    this.thinking.hidden = !model.aiThinking;
    const counter = turnCounter(state);
    this.turnMain.textContent = counter.main;
    this.turnSub.textContent = counter.sub;
    this.turnBar.style.width = `${Math.min(100, (100 * state.turnsPlayed) / state.turnLimit)}%`;

    for (const p of [0, 1] as const) {
      const card = this.cards[p];
      const owned = wellsOwned(state, p);
      const active = !over && state.toMove === p;
      card.root.classList.toggle('shadow-glow', active);
      card.root.classList.toggle('border-gold/60', active);
      card.tag.textContent = this.seatTag(settings, online, p);
      card.supply.textContent = String(state.supply[p]);
      card.wells.textContent = String(owned);
      card.wellsGoal.textContent = ` / ${state.wellsToWin}`;
      card.wellPips.forEach((pip, i) => pip.classList.toggle('pip-on', i < owned));
      if (card.owned >= 0 && owned > card.owned) this.pop(card.wellPips.slice(card.owned, owned));
      card.owned = owned;
      card.squares.textContent = String(squaresOwned(state, p));
    }

    this.undoBtn.disabled = !model.canUndo;
    for (const [mode, btn] of Object.entries(this.modeButtons)) btn.setAttribute('aria-pressed', String(settings.mode === mode));
    this.aiOptions.hidden = settings.mode !== 'ai';
    this.localButtons.hidden = settings.mode === 'online';
    this.onlineHost.hidden = settings.mode !== 'online';
    this.leaderboardHost.hidden = settings.mode !== 'online';
    this.sideSelect.value = String(settings.humanSide);
    this.levelSelect.value = settings.level;

    this.renderLog(model.log);
  }

  /**
   * Rebuilds the move log when a new log array arrives (the controller never
   * mutates a log it has handed out) and scrolls to the newest entry.
   */
  private renderLog(log: PanelModel['log']): void {
    if (log === this.lastLog) return;
    this.lastLog = log;
    clearChildren(this.logList);
    if (log.length === 0) {
      this.logList.append(htmlEl('li', { class: 'text-ink-faint' }, ['No moves yet.']));
    }
    const lines = log.flat();
    lines.forEach((line, i) => {
      const dark = / Dark: /.test(line);
      const last = i === lines.length - 1;
      const dot = dark ? 'before:bg-[#08080a] before:ring-1 before:ring-white/30' : 'before:bg-[#f1e8d4]';
      this.logList.append(htmlEl('li', {
        class: `relative rounded-md py-0.5 pr-1 pl-5 before:absolute before:left-1.5 before:top-[0.72em] before:size-[7px] before:rounded-full ${dot} `
          + (last ? 'bg-white/5 text-ink' : 'text-ink-dim'),
      }, [line]));
    });
    const scroller = this.logList.parentElement;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    const newest = this.logList.lastElementChild;
    if (newest && lines.length > 0) {
      void animateEl(newest, { opacity: [0, 1], transform: ['translateX(-6px)', 'none'] }, { duration: 0.25 });
    }
  }

  /**
   * Updates the header's account button: the signed-in username (and rating,
   * when known), or an invitation to sign in when `name` is null.
   */
  setAccount(name: string | null, rating?: string): void {
    this.account = { name, rating };
    const btn = this.accountBtn;
    if (!btn) return;
    clearChildren(btn);
    btn.append(icon(ICON_USER));
    if (name === null) {
      // Phones show the short label so the top bar fits beside the page tabs.
      btn.append(htmlEl('span', { class: 'max-sm:hidden' }, ['Sign in to play online']), htmlEl('span', { class: 'sm:hidden' }, ['Sign in']));
      btn.title = 'Create an account or sign in to play people online and join the leaderboard';
      btn.setAttribute('aria-label', 'Sign in to play online');
    } else {
      btn.removeAttribute('aria-label');
      btn.append(htmlEl('span', { class: 'text-ink' }, [name]));
      const flair = flairBadge(this.accountFlair, 15);
      if (flair) btn.append(flair);
      if (rating !== undefined) {
        btn.append(htmlEl('span', { class: 'rounded-full bg-gold/15 px-1.5 text-xs font-medium tabular-nums text-gold' }, [rating]));
      }
      btn.title = 'Your online lobby, games and leaderboard';
    }
  }

  /** Shows `itemId` as the flair beside the signed-in name in the header (null for none). */
  setAccountFlair(itemId: string | null): void {
    if (itemId === this.accountFlair) return;
    this.accountFlair = itemId;
    this.setAccount(this.account.name, this.account.rating);
  }

  /** The small label on a player's card: "You", "Computer", the online opponent's name, or nothing. */
  private seatTag(settings: Settings, online: OnlineSeat | null, p: Player): string {
    if (settings.mode === 'ai') return isComputer(settings, p) ? 'Computer' : 'You';
    if (!online) return '';
    if (online.side === p) return 'You';
    return online.names[p] ?? 'Open seat';
  }

  /** Replaces the status text, fading the new text in when it actually changed. */
  private setStatus(text: string): void {
    if (this.statusText.textContent === text) return;
    this.statusText.textContent = text;
    void animateEl(this.statusText, { opacity: [0.2, 1] }, { duration: 0.3 });
  }

  /** Gives newly filled well segments a quick spring "pop". */
  private pop(pips: HTMLElement[]): void {
    for (const pip of pips) {
      void animateEl(pip, { transform: ['scaleY(0.3)', 'scaleY(2.2)', 'scaleY(1)'] }, { duration: 0.45, ease: 'easeOut' });
    }
  }
}
