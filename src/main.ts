/**
 * Entry point (website and mobile app): loads the stylesheet, mounts the game
 * controller onto the top bar, board, board-toolbar and panel containers
 * declared in index.html, keeps the player's cosmetic rewards, and, when online
 * play is configured, adds the Play / Leaderboards / Rewards tabs to the top bar.
 * On the website it registers the offline service worker; in the app it sets up
 * the phone shell (status bar, splash screen, back button) instead.
 * Only the flat board and the panel load here; the 3D board and the
 * Leaderboards and Rewards pages arrive later as separate chunks (see
 * ui/board/BoardSwitcher and ui/TabBar).
 */
import './styles/main.css';
import { ONLINE_CONFIG, type OnlineConfig } from './online/config';
import { Rewards } from './ui/cosmetics/Rewards';
import { UnlockToast } from './ui/cosmetics/UnlockToast';
import { byId } from './ui/dom';
import { GameController } from './ui/GameController';
import { isNativeApp } from './platform/app';
import { registerServiceWorker } from './platform/serviceWorker';
import { TabBar } from './ui/TabBar';
import type { LeaderboardsPage } from './ui/leaderboards/LeaderboardsPage';
import type { RewardsPage } from './ui/cosmetics/RewardsPage';

/**
 * Creates the rewards and the game, the page tabs when there is an online
 * backend, then sets up the website's or the app's extras.
 */
function start(): void {
  const rewards = new Rewards(ONLINE_CONFIG);
  const game = new GameController({ header: byId('topbar'), board: byId('board'), boardTools: byId('board-tools'), panel: byId('panel') }, rewards);
  const tabs = ONLINE_CONFIG ? mountTabs(game, rewards, ONLINE_CONFIG) : null;
  const toast = new UnlockToast(document.body, () => tabs?.select('rewards'));
  rewards.onUnlocked = (ids) => toast.show(ids);
  if (isNativeApp()) void import('./platform/nativeShell').then((shell) => shell.setupNativeShell());
  else registerServiceWorker();
}

/**
 * Adds the Play / Leaderboards / Rewards tabs. Each page is imported the
 * first time its tab opens; their "Play ranked" and "Sign in" buttons return
 * to the Play tab and open online play.
 */
function mountTabs(game: GameController, rewards: Rewards, config: OnlineConfig): TabBar {
  let leaderboards: LeaderboardsPage | null = null;
  let rewardsPage: RewardsPage | null = null;
  /** Switches to the Play tab and brings up the sign-in or lobby card. */
  const goOnline = () => {
    tabs.select('play');
    game.openAccount();
  };
  const tabs: TabBar = new TabBar(game.navSlot, {
    play: byId('play-view'),
    leaderboards: byId('leaderboards-view'),
    rewards: byId('rewards-view'),
    /** Loads the Leaderboards page the first time its tab opens, then refreshes it. */
    async onLeaderboardsOpen(host) {
      if (!leaderboards) {
        const { LeaderboardsPage } = await import('./ui/leaderboards/LeaderboardsPage');
        leaderboards ??= new LeaderboardsPage(host, config, { onPlay: goOnline });
      }
      await leaderboards.open();
    },
    /** Loads the Rewards page the first time its tab opens, then refreshes it. */
    async onRewardsOpen(host) {
      if (!rewardsPage) {
        const { RewardsPage } = await import('./ui/cosmetics/RewardsPage');
        rewardsPage ??= new RewardsPage(host, rewards, { onSignIn: goOnline });
      }
      await rewardsPage.open();
    },
  });
  return tabs;
}

start();
