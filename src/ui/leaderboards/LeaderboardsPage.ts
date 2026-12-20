/**
 * Runs the Leaderboards tab: loads the shared online backend on first open,
 * reads the open board, every listed player's win streak and best season
 * trophy, and the signed-in player's standing (including this season), and
 * hands them to LeaderboardsView.
 *
 * Boards are read fresh when the tab opens or a board is picked, unless the
 * same board was read less than REFRESH_MS ago. Results that arrive after the
 * player switched to another board are dropped.
 *
 * The season and "This week" boards are counted by the database
 * (rating_gains; see supabase/migrations/20261218040000_seasons.sql).
 */
import { loadBackend, type OnlineBackend } from '../../online/backend';
import type { OnlineConfig } from '../../online/config';
import { boardScore, climbWindowStart, sharedRanks, type BoardKind, type PlayerStats } from '../../online/leaderboards';
import type { Profile } from '../../shared/protocol';
import { LEADERBOARD_MIN_MATCHES } from '../../shared/rating';
import { SEASON_MIN_MATCHES, bestTrophy, seasonOf, seasonStanding } from '../../online/seasons';
import { LeaderboardsView, type BoardRow, type Standing } from './LeaderboardsView';

/** Players listed per board. */
const BOARD_SIZE = 50;

/** Season places read to find the signed-in player's own (the most rating_gains returns). */
const SEASON_STANDING_SIZE = 200;

/** A board read more recently than this is shown again without asking the server. */
const REFRESH_MS = 30_000;

/** What the page needs from the rest of the app. */
export interface LeaderboardsHandlers {
  /** Go to online play (the Play tab's sign-in or lobby card). */
  onPlay(): void;
}

/** One board's rows and when they were read. */
interface CachedBoard {
  rows: BoardRow[];
  at: number;
}

/** Owns the Leaderboards tab's data and view. */
export class LeaderboardsPage {
  private readonly view: LeaderboardsView;
  private backend: OnlineBackend | null = null;
  private kind: BoardKind = 'season';
  private readonly cache = new Map<BoardKind, CachedBoard>();
  /** Bumped on every load so late replies for an older request are ignored. */
  private loadId = 0;

  /** Builds the empty page inside `host`. Nothing is read until open(). */
  constructor(host: HTMLElement, private readonly config: OnlineConfig, private readonly handlers: LeaderboardsHandlers) {
    this.view = new LeaderboardsView(host, {
      onBoard: (kind) => this.selectBoard(kind),
      onPlay: () => this.handlers.onPlay(),
      onRetry: () => void this.load(true),
    });
    this.view.selectBoard(this.kind);
    this.view.showSeason(seasonOf(new Date()), new Date());
  }

  /** The tab was opened: connect on first use, then refresh the open board and the standing. */
  async open(): Promise<void> {
    await this.load(false);
  }

  /** Switches to board `kind` and loads it. */
  private selectBoard(kind: BoardKind): void {
    if (kind === this.kind) return;
    this.kind = kind;
    this.view.selectBoard(kind);
    void this.load(false);
  }

  /** Loads the open board (from the cache when fresh, unless `force`) and the player's standing. */
  private async load(force: boolean): Promise<void> {
    const id = ++this.loadId;
    const kind = this.kind;
    const cached = this.cache.get(kind);
    if (cached && !force && Date.now() - cached.at < REFRESH_MS) {
      this.view.showBoard(kind, cached.rows);
      return;
    }
    if (!cached) this.view.showLoading();
    try {
      const backend = await this.connect();
      const [rows, standing] = await Promise.all([this.readBoard(backend, kind), this.readStanding(backend)]);
      if (id !== this.loadId) return;
      this.cache.set(kind, { rows, at: Date.now() });
      this.view.showBoard(kind, rows);
      this.view.showStanding(standing);
    } catch (err) {
      if (id !== this.loadId) return;
      this.view.showError(err instanceof Error ? err.message : 'Could not load the leaderboard.');
    }
  }

  /** The shared backend, loaded once; signing in or out refreshes the page. */
  private async connect(): Promise<OnlineBackend> {
    if (this.backend) return this.backend;
    const backend = await loadBackend(this.config);
    this.backend = backend;
    backend.onAuthChange(() => {
      this.cache.clear();
      void this.load(true);
    });
    return backend;
  }

  /** Reads one board's rows, ranked, with the signed-in player marked and everyone's streak and best trophy filled in. */
  private async readBoard(backend: OnlineBackend, kind: BoardKind): Promise<BoardRow[]> {
    const rows = await this.readRanking(backend, kind);
    const ids = rows.map((r) => r.profile.id);
    const [streaks, trophies] = await Promise.all([
      kind === 'streaks' ? Promise.resolve(null) : readStats(backend, ids),
      backend.seasonTrophies(ids),
    ]);
    return rows.map((row) => ({
      ...row,
      streak: streaks ? streaks.get(row.profile.id)?.current_streak ?? 0 : row.streak,
      trophy: bestTrophy(trophies.filter((t) => t.player === row.profile.id)),
    }));
  }

  /** Reads one board's players in order and gives them their places. */
  private async readRanking(backend: OnlineBackend, kind: BoardKind): Promise<BoardRow[]> {
    const meId = backend.user()?.id ?? null;
    if (kind === 'season' || kind === 'climbers') {
      const now = new Date();
      const gains = kind === 'season'
        ? await backend.ratingGains(seasonOf(now).start, seasonOf(now).end, SEASON_MIN_MATCHES, BOARD_SIZE)
        // "This week" lists only players who gained.
        : (await backend.ratingGains(climbWindowStart(now), now, 1, BOARD_SIZE)).filter((g) => g.gain > 0);
      const profiles = await readProfiles(backend, gains.map((g) => g.player));
      // A player whose account was deleted since has no profile; leave them out.
      return gains.filter((g) => profiles.has(g.player)).map((gain) => ({
        rank: gain.place, profile: profiles.get(gain.player)!, me: gain.player === meId, gain, streak: 0, trophy: null,
      }));
    }
    if (kind === 'streaks') {
      const top = await backend.topStreaks(BOARD_SIZE);
      const profiles = await readProfiles(backend, top.map((s) => s.player_id));
      const shown = top.filter((s) => profiles.has(s.player_id));
      const ranks = sharedRanks(shown.map((s) => s.current_streak));
      return shown.map((stats, i) => ({
        rank: ranks[i], profile: profiles.get(stats.player_id)!, me: stats.player_id === meId, stats, streak: stats.current_streak, trophy: null,
      }));
    }
    const top = await backend.leaderboard(BOARD_SIZE, kind);
    const ranks = sharedRanks(top.map((p) => boardScore(kind, p)));
    return top.map((profile, i) => ({ rank: ranks[i], profile, me: profile.id === meId, streak: 0, trophy: null }));
  }

  /** The signed-in player's place on the rating board, season, streaks and trophies, or null when signed out. */
  private async readStanding(backend: OnlineBackend): Promise<Standing | null> {
    const me = backend.user();
    if (!me) return null;
    const season = seasonOf(new Date());
    const [[profile], stats, gains, trophies] = await Promise.all([
      backend.profiles([me.id]),
      readStats(backend, [me.id]),
      backend.ratingGains(season.start, season.end, 1, SEASON_STANDING_SIZE),
      backend.seasonTrophies([me.id]),
    ]);
    if (!profile) return null;
    const [above, listed] = await Promise.all([
      isListed(profile) ? backend.playersRatedAbove(profile.rating) : Promise.resolve(0),
      backend.playersRatedAbove(-1),
    ]);
    return {
      profile,
      rank: isListed(profile) ? above + 1 : null,
      listed,
      stats: stats.get(me.id) ?? null,
      season: seasonStanding(gains, me.id),
      trophies,
    };
  }
}

/** Reads profiles by id, keyed by id. */
async function readProfiles(backend: OnlineBackend, ids: string[]): Promise<Map<string, Profile>> {
  return new Map((await backend.profiles(ids)).map((p) => [p.id, p]));
}

/** Reads player stats by id, keyed by id (players with no rated match have none). */
async function readStats(backend: OnlineBackend, ids: string[]): Promise<Map<string, PlayerStats>> {
  return new Map((await backend.playerStats(ids)).map((s) => [s.player_id, s]));
}

/** True once a player has enough rated matches for the rating and wins boards. */
function isListed(p: Profile): boolean {
  return p.games_played >= LEADERBOARD_MIN_MATCHES;
}
