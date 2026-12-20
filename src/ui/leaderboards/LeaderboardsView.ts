/**
 * The Leaderboards page's DOM: a heading, the "Your standing" card (with the
 * player's rank tier, progress to the next one, this season's place and
 * their trophies), the board switcher (Season / Top rated / Most wins /
 * This week / Streaks) and the ranked table. Each listed name carries its
 * tier badge, its best season trophy and, on a hot win streak, a flame.
 * Pure DOM: it draws what LeaderboardsPage hands it and reports clicks
 * through LeaderboardsActions; it never touches the network.
 *
 * Each player name is followed by their equipped flair (see
 * ui/cosmetics/badges), in a slot marked `data-flair-for="<player id>"`.
 */
import { flairBadge } from '../cosmetics/badges';
import {
  BOARDS, isHotStreak, matchesUntilListed, recordText, winRate, type BoardKind, type Gain, type PlayerStats,
} from '../../online/leaderboards';
import { SEASON_MIN_MATCHES, daysLeft, ordinal, trophyText, type Season, type SeasonEntry, type Trophy } from '../../online/seasons';
import type { Profile } from '../../shared/protocol';
import { formatRating, isProvisional, PROVISIONAL_MATCHES } from '../../shared/rating';
import { nextTier, playerTier, tierProgress, type Tier } from '../../online/tiers';
import { clearChildren, htmlEl, svgEl } from '../dom';

/** One ranked row of a board. */
export interface BoardRow {
  /** Place on the board; tied players share a place. */
  rank: number;
  profile: Profile;
  /** True for the signed-in player. */
  me: boolean;
  /** The rating gained, on the season and climbers boards only. */
  gain?: Gain;
  /** Streaks, on the streaks board only. */
  stats?: PlayerStats;
  /** Current ranked win streak (0 when not on one). */
  streak: number;
  /** The player's best season trophy, or null. */
  trophy: Trophy | null;
}

/** The signed-in player's standing, as shown in the card above the boards. */
export interface Standing {
  profile: Profile;
  /** Place on the rating board, or null while not listed yet. */
  rank: number | null;
  /** Players listed on the rating board. */
  listed: number;
  /** Win streaks, or null before the player's first rated match. */
  stats: PlayerStats | null;
  /** This season so far, or null with no rated match this month. */
  season: SeasonEntry | null;
  /** Trophies from finished seasons, newest first. */
  trophies: Trophy[];
}

/** What the page asks of its owner. */
export interface LeaderboardsActions {
  /** Switch to another board. */
  onBoard(kind: BoardKind): void;
  /** "Sign in to play ranked" / "Play ranked": go to online play. */
  onPlay(): void;
  /** "Try again" after a failed load. */
  onRetry(): void;
}

/** Tint of the rank badge for the top three places (gold, silver, bronze). */
const MEDALS = ['bg-gold text-[#1d1405]', 'bg-[#c9ccd3] text-[#16171a]', 'bg-[#b07a4a] text-[#1b110b]'];

/** The table's columns per board: header text and its alignment class. */
const COLUMNS: Record<BoardKind, [string, string][]> = {
  season: [['#', ''], ['Player', 'text-left'], ['Gained', 'text-right'], ['Matches', 'text-right max-sm:hidden'], ['Rating', 'text-right']],
  rating: [['#', ''], ['Player', 'text-left'], ['Rating', 'text-right'], ['W–L–D', 'text-right max-sm:hidden'], ['Win %', 'text-right']],
  wins: [['#', ''], ['Player', 'text-left'], ['Wins', 'text-right'], ['Matches', 'text-right max-sm:hidden'], ['Rating', 'text-right']],
  climbers: [['#', ''], ['Player', 'text-left'], ['Gained', 'text-right'], ['Matches', 'text-right max-sm:hidden'], ['Rating', 'text-right']],
  streaks: [['#', ''], ['Player', 'text-left'], ['Streak', 'text-right'], ['Best', 'text-right max-sm:hidden'], ['Rating', 'text-right']],
};

/** Tint of a trophy cup by place (gold, silver, bronze). */
const TROPHY_COLOURS = ['#e2b65a', '#c9ccd3', '#b07a4a'];

/** Path data of the trophy cup icon (24 x 24 grid). */
const CUP = 'M7 3h10v2h3v2a4 4 0 0 1-4 4h-.3A5 5 0 0 1 13 13.9V17h3v3H8v-3h3v-3.1A5 5 0 0 1 8.3 11H8a4 4 0 0 1-4-4V5h3V3zm-1 4a2 2 0 0 0 1.2 1.8A5 5 0 0 1 7 8V7H6zm12 0h-1v1a5 5 0 0 1-.2.8A2 2 0 0 0 18 7z';

/** Path data of the flame icon shown for a hot streak (24 x 24 grid). */
const FLAME = 'M12 2c1 3.5 5 5.5 5 10.5A5 5 0 0 1 7 12.5c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3-1-5.5 1-9z';

/** Grid template shared by the header row and every player row, so columns line up. */
const GRID = 'grid grid-cols-[2.25rem_minmax(0,1fr)_4.5rem_5.5rem_4rem] items-center gap-x-3 max-sm:grid-cols-[2rem_minmax(0,1fr)_4.25rem_3.75rem]';

/** Renders the Leaderboards page inside its host element. */
export class LeaderboardsView {
  private readonly standing: HTMLElement;
  private readonly tabs: Record<BoardKind, HTMLButtonElement>;
  private readonly blurb: HTMLElement;
  private readonly table: HTMLElement;
  /** The signed-in player's streaks, while their standing card is drawn. */
  private standingStats: PlayerStats | null = null;
  /** The open board. */
  private kind: BoardKind = 'season';
  /** The current season and its whole days left, once known. */
  private season: Season | null = null;
  private seasonDaysLeft = 0;

  /** Builds the page's frame (heading, standing card, board tabs, empty table) inside `host`. */
  constructor(host: HTMLElement, private readonly actions: LeaderboardsActions) {
    clearChildren(host);
    this.standing = htmlEl('section', { class: 'card', 'aria-label': 'Your standing' });
    this.tabs = {
      season: this.buildTab('season'),
      rating: this.buildTab('rating'),
      wins: this.buildTab('wins'),
      climbers: this.buildTab('climbers'),
      streaks: this.buildTab('streaks'),
    };
    this.blurb = htmlEl('p', { class: 'mt-3 text-sm text-ink-faint' });
    this.table = htmlEl('div', { role: 'table', 'aria-label': 'Leaderboard', class: 'mt-4' });
    host.append(htmlEl('div', { class: 'mx-auto flex w-full max-w-[760px] flex-col gap-4' }, [
      htmlEl('div', { class: 'flex flex-col gap-1 pt-2' }, [
        htmlEl('h2', { class: 'm-0 text-2xl font-semibold tracking-tight' }, ['Leaderboards']),
        htmlEl('p', { class: 'm-0 text-sm text-ink-dim' }, ['Ranked matches only. Win best-of-5 matches to climb.']),
      ]),
      this.standing,
      htmlEl('section', { class: 'card' }, [
        // Five boards overflow a phone; the switcher scrolls sideways there.
        htmlEl('div', { class: 'seg scroll-thin flex w-full overflow-x-auto', role: 'group', 'aria-label': 'Board' }, Object.values(this.tabs)),
        this.blurb,
        this.table,
      ]),
    ]));
  }

  /** Marks `kind` as the open board and shows its explanation. */
  selectBoard(kind: BoardKind): void {
    this.kind = kind;
    for (const [id, btn] of Object.entries(this.tabs)) btn.setAttribute('aria-pressed', String(id === kind));
    this.renderBlurb();
  }

  /** Sets the current season, named (with the days left) above the season board. */
  showSeason(season: Season, now: Date): void {
    this.season = season;
    this.seasonDaysLeft = daysLeft(season, now);
    this.renderBlurb();
  }

  /** Writes the open board's explanation; the season board leads with the season's name and days left. */
  private renderBlurb(): void {
    clearChildren(this.blurb);
    if (this.kind === 'season' && this.season) {
      const left = this.seasonDaysLeft === 1 ? 'ends today' : `ends in ${this.seasonDaysLeft} days`;
      this.blurb.append(htmlEl('strong', { class: 'font-semibold text-ink' }, [`${this.season.name} season`]), ` ${left}. `);
    }
    this.blurb.append(BOARDS[this.kind].blurb);
  }

  /** Shows a quiet loading line in place of the table. */
  showLoading(): void {
    this.setTable([htmlEl('p', { class: 'py-6 text-center text-sm text-ink-faint' }, ['Loading…'])]);
  }

  /** Shows a failed load with a "Try again" button. */
  showError(message: string): void {
    const retry = htmlEl('button', { type: 'button', class: 'btn mt-3' }, ['Try again']);
    retry.addEventListener('click', () => this.actions.onRetry());
    this.setTable([htmlEl('div', { class: 'py-6 text-center text-sm text-[#ffb3c0]' }, [message, htmlEl('br'), retry])]);
  }

  /** Fills the table for board `kind`; an empty list shows an invitation instead. */
  showBoard(kind: BoardKind, rows: readonly BoardRow[]): void {
    if (rows.length === 0) {
      const text = kind === 'season'
        ? `Nobody has placed this season yet. Play ${SEASON_MIN_MATCHES} ranked matches this month to be the first.`
        : kind === 'climbers'
        ? 'Nobody has gained rating this week yet. Win a ranked match to top this list.'
        : kind === 'streaks'
          ? 'Nobody is on a win streak right now. Win a ranked match to start one.'
          : 'Nobody is listed yet. Finish 5 ranked matches to be the first.';
      this.setTable([htmlEl('p', { class: 'py-6 text-center text-sm text-ink-faint' }, [text])]);
      return;
    }
    const header = htmlEl('div', { role: 'row', class: `${GRID} border-b border-line px-2 pb-2 text-xs font-medium text-ink-faint` },
      COLUMNS[kind].map(([text, align]) => htmlEl('span', { role: 'columnheader', class: align }, [text])));
    this.setTable([header, ...rows.map((row) => this.buildRow(kind, row))]);
  }

  /**
   * Fills the "Your standing" card: the signed-in player's place, rating and
   * record, or what they need to get listed. `null` (signed out) invites
   * them to sign in.
   */
  showStanding(standing: Standing | null): void {
    clearChildren(this.standing);
    this.standingStats = standing?.stats ?? null;
    const play = htmlEl('button', { type: 'button', class: 'btn btn-gold flex-none' }, [standing ? 'Play ranked' : 'Sign in to play ranked']);
    play.addEventListener('click', () => this.actions.onPlay());
    if (!standing) {
      this.standing.append(htmlEl('div', { class: 'flex flex-wrap items-center justify-between gap-3' }, [
        htmlEl('p', { class: 'm-0 text-sm text-ink-dim' }, ['Sign in and play ranked matches to get your name on the board.']),
        play,
      ]));
      return;
    }
    const p = standing.profile;
    const toGo = matchesUntilListed(p);
    const place = standing.rank !== null
      ? `#${standing.rank}`
      : '—';
    const note = toGo > 0
      ? `${toGo} more ranked ${toGo === 1 ? 'match' : 'matches'} to join the board.`
      : isProvisional(p.games_played)
        ? `Rating settles after ${PROVISIONAL_MATCHES} ranked matches (${PROVISIONAL_MATCHES - p.games_played} to go).`
        : `Ranked ${standing.rank} of ${standing.listed} listed players.`;
    this.standing.append(
      htmlEl('div', { class: 'flex flex-wrap items-center justify-between gap-3' }, [
        htmlEl('div', { class: 'min-w-0' }, [
          htmlEl('p', { class: 'm-0 text-xs font-medium text-ink-faint' }, ['Your standing']),
          htmlEl('p', { class: 'm-0 truncate text-lg font-semibold' }, [p.username]),
        ]),
        play,
      ]),
      htmlEl('dl', { class: 'mt-3 grid grid-cols-2 gap-x-2 gap-y-3 sm:grid-cols-4' }, [
        stat('Place', place),
        stat('Rating', formatRating(p.rating, p.games_played)),
        stat('Record', recordText(p)),
        stat('Win %', p.games_played > 0 ? `${winRate(p)}%` : '—'),
      ]),
      htmlEl('p', { class: 'mt-3 mb-0 text-sm text-ink-dim' }, [note]),
      ...this.buildTierBlock(p),
      this.buildSeasonBlock(standing),
    );
  }

  /**
   * The standing card's season line: this month's place and gain (or what
   * is needed to place), then the player's trophies from past seasons.
   */
  private buildSeasonBlock(standing: Standing): HTMLElement {
    const entry = standing.season;
    const name = this.season ? `${this.season.name} season` : 'This season';
    let text: string;
    if (!entry) text = `${name}: play ${SEASON_MIN_MATCHES} ranked matches this month to place.`;
    else if (entry.place === null) {
      const toGo = SEASON_MIN_MATCHES - entry.matches;
      text = `${name}: ${toGo} more ranked ${toGo === 1 ? 'match' : 'matches'} this month to place.`;
    } else text = `${name}: ${ordinal(entry.place)} place, ${signed(entry.gain)} in ${entry.matches} matches.`;
    const trophies = standing.trophies.map((t) => htmlEl('span', {
      class: 'inline-flex items-center gap-1 rounded-full bg-white/6 px-2 py-0.5 text-xs text-ink-dim',
    }, [cup(t.place), trophyText(t)]));
    return htmlEl('div', { class: 'mt-4 border-t border-line pt-4 text-sm' }, [
      htmlEl('p', { class: 'm-0 text-ink-dim' }, [text]),
      ...(trophies.length > 0 ? [htmlEl('div', { class: 'mt-2 flex flex-wrap gap-1.5' }, trophies)] : []),
    ]);
  }

  /**
   * The standing card's tier line: the player's tier badge, their win streak,
   * and a bar showing how far they are toward the next tier. Unranked
   * players (too few matches) get nothing; the note above says what they need.
   */
  private buildTierBlock(p: Profile): HTMLElement[] {
    const tier = playerTier(p.rating, p.games_played);
    if (!tier) return [];
    const next = nextTier(p.rating);
    const goal = next ? `${next.pointsToGo} points to ${next.tier.name}` : 'Top tier';
    const fill = htmlEl('span', { class: `block h-full rounded-full tier-fill-${tier.id}` });
    fill.style.width = `${Math.round(100 * tierProgress(p.rating))}%`;
    return [htmlEl('div', { class: 'mt-4 border-t border-line pt-4' }, [
      htmlEl('div', { class: 'flex flex-wrap items-center justify-between gap-2 text-sm' }, [
        htmlEl('span', { class: 'flex items-center gap-2' }, [tierBadge(tier, true), htmlEl('span', { class: 'text-ink-dim' }, [goal])]),
        this.streakText(),
      ]),
      htmlEl('div', { class: 'mt-2 h-1.5 overflow-hidden rounded-full bg-white/8', 'aria-hidden': 'true' }, [fill]),
    ])];
  }

  /** The win streak line of the standing card, filled by showStanding's caller through `standingStats`. */
  private streakText(): HTMLElement {
    const stats = this.standingStats;
    const current = stats?.current_streak ?? 0;
    const best = stats?.best_streak ?? 0;
    return htmlEl('span', { class: 'flex items-center gap-1.5 text-ink-dim' }, [
      ...(isHotStreak(current) ? [flame()] : []),
      `Win streak ${current} · best ${best}`,
    ]);
  }

  // ---------------------------------------------------------------- helpers

  /** Creates one board tab button. */
  private buildTab(kind: BoardKind): HTMLButtonElement {
    const btn = htmlEl('button', { type: 'button', class: 'max-sm:px-1.5 max-sm:text-[0.8rem]' }, [BOARDS[kind].label]);
    btn.addEventListener('click', () => this.actions.onBoard(kind));
    return btn;
  }

  /** Builds one player row: rank badge, name (and flair slot), then the board's three numbers. */
  private buildRow(kind: BoardKind, row: BoardRow): HTMLElement {
    const p = row.profile;
    const flair = flairBadge(p.flair);
    const badge = htmlEl('span', {
      class: `inline-flex size-7 items-center justify-center rounded-full text-xs font-semibold tabular-nums ${MEDALS[row.rank - 1] ?? 'text-ink-faint'}`,
    }, [String(row.rank)]);
    const name = htmlEl('span', { role: 'cell', class: 'flex min-w-0 items-center gap-2' }, [
      htmlEl('span', { class: `min-w-[4.5rem] truncate font-medium ${row.me ? 'text-gold-hi' : 'text-ink'}` }, [p.username]),
      ...tierOrNothing(p),
      ...(row.trophy ? [htmlEl('span', { class: 'flex flex-none', title: trophyText(row.trophy) }, [cup(row.trophy.place)])] : []),
      ...(isHotStreak(row.streak) ? [htmlEl('span', { class: 'flex flex-none items-center gap-0.5 text-xs font-semibold text-[#ff9b4a]', title: `${row.streak} ranked wins in a row` }, [flame(), String(row.streak)])] : []),
      htmlEl('span', { class: 'flex flex-none empty:hidden', 'data-flair-for': p.id }, flair ? [flair] : []),
      // Phones rely on the row's highlight alone, to leave room for the name.
      ...(row.me ? [htmlEl('span', { class: 'flex-none rounded-full bg-gold/15 px-1.5 text-[0.68rem] font-medium text-gold max-sm:hidden' }, ['You'])] : []),
    ]);
    const rating = formatRating(p.rating, p.games_played);
    const cells: [string, string][] = kind === 'rating'
      ? [[rating, 'font-semibold text-ink'], [recordText(p), 'text-ink-dim max-sm:hidden'], [`${winRate(p)}%`, 'text-ink-dim']]
      : kind === 'wins'
        ? [[String(p.wins), 'font-semibold text-ink'], [String(p.games_played), 'text-ink-dim max-sm:hidden'], [rating, 'text-ink-dim']]
        : kind === 'streaks'
          ? [[String(row.stats?.current_streak ?? 0), 'font-semibold text-[#ff9b4a]'], [String(row.stats?.best_streak ?? 0), 'text-ink-dim max-sm:hidden'], [rating, 'text-ink-dim']]
          : [[signed(row.gain?.gain ?? 0), `font-semibold ${(row.gain?.gain ?? 0) >= 0 ? 'text-[#7fd6a8]' : 'text-[#ffb3c0]'}`],
            [String(row.gain?.matches ?? 0), 'text-ink-dim max-sm:hidden'], [rating, 'text-ink-dim']];
    return htmlEl('div', {
      role: 'row',
      class: `${GRID} rounded-xl px-2 py-2 text-sm tabular-nums ${row.me ? 'bg-gold/8 ring-1 ring-gold/30' : 'odd:bg-white/[0.025]'}`,
    }, [
      htmlEl('span', { role: 'cell' }, [badge]),
      name,
      ...cells.map(([text, cls]) => htmlEl('span', { role: 'cell', class: `text-right ${cls}` }, [text])),
    ]);
  }

  /** Replaces the table's content. */
  private setTable(children: HTMLElement[]): void {
    clearChildren(this.table);
    this.table.append(...children);
  }
}

/** One labelled number in the standing card. */
function stat(label: string, value: string): HTMLElement {
  return htmlEl('div', { class: 'flex flex-col gap-0.5' }, [
    htmlEl('dt', { class: 'text-[0.7rem] text-ink-faint' }, [label]),
    htmlEl('dd', { class: 'm-0 text-lg font-semibold tabular-nums text-ink' }, [value]),
  ]);
}

/**
 * A tier badge: a small gem in the tier's colour, with the tier's name
 * (`withName`, or on wide screens only otherwise, to keep phone rows short).
 */
function tierBadge(tier: Tier, withName = false): HTMLElement {
  const compact = withName ? '' : 'max-sm:bg-transparent max-sm:px-0';
  return htmlEl('span', {
    class: `tier-badge tier-${tier.id} inline-flex flex-none items-center gap-1 rounded-full px-1.5 py-px text-[0.68rem] font-semibold ${compact}`,
    title: `${tier.name} tier`,
  }, [
    htmlEl('span', { class: 'tier-gem size-2 rounded-full', 'aria-hidden': 'true' }),
    htmlEl('span', { class: withName ? '' : 'max-sm:hidden' }, [tier.name]),
  ]);
}

/** The tier badge for a listed player, or nothing for an unranked one. */
function tierOrNothing(p: Profile): HTMLElement[] {
  const tier = playerTier(p.rating, p.games_played);
  return tier ? [tierBadge(tier)] : [];
}

/** The small flame icon of a hot win streak. */
function flame(): SVGSVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 24 24', fill: '#ff9b4a', 'aria-hidden': 'true', class: 'size-3.5 flex-none' });
  svgEl('path', { d: FLAME }, svg);
  return svg;
}

/** A season trophy cup, tinted by place. */
function cup(place: number): SVGSVGElement {
  const svg = svgEl('svg', {
    viewBox: '0 0 24 24', fill: TROPHY_COLOURS[place - 1] ?? TROPHY_COLOURS[2], 'aria-hidden': 'true', class: 'size-3.5 flex-none',
  });
  svgEl('path', { d: CUP }, svg);
  return svg;
}

/** A rating change with its sign, e.g. "+48" or "−12". */
function signed(n: number): string {
  return n >= 0 ? `+${n}` : `−${-n}`;
}
