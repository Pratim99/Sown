/**
 * The Rewards tab: the player's look (name with flair and title), then every
 * flair and title in the game. Owned items can be equipped; locked items
 * show exactly what earns them and how far along the player is.
 *
 * Pure DOM over a Rewards state: it redraws whenever the state changes and
 * sends Equip and Sign in clicks out through RewardsPageActions.
 */
import { itemsOfKind, type CosmeticItem, type CosmeticKind } from '../../cosmetics/catalog';
import { progressOf } from '../../cosmetics/progress';
import { START_RATING } from '../../online/rating';
import { clearChildren, htmlEl, svgEl } from '../dom';
import { flairIcon } from './badges';
import type { Rewards, RewardsState } from './Rewards';

/** What the page asks of the rest of the app. */
export interface RewardsPageActions {
  /** "Sign in": go to the Play tab's sign-in card. */
  onSignIn(): void;
}

/** Each section of the page: its kind, heading and one-line explanation. */
const SECTIONS: { kind: CosmeticKind; title: string; blurb: string }[] = [
  { kind: 'flair', title: 'Flairs', blurb: 'A badge beside your name in games, the lobby and the leaderboards.' },
  { kind: 'title', title: 'Titles', blurb: 'A line under your name in the lobby.' },
];

/** Path data of the small padlock on locked items (24 x 24 grid). */
const ICON_LOCK = 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z';

/** Renders the Rewards tab inside its host element. */
export class RewardsPage {
  private readonly look: HTMLElement;
  private readonly message: HTMLElement;
  private readonly grids: Record<CosmeticKind, HTMLElement>;
  private readonly counts: Record<CosmeticKind, HTMLElement>;
  /** The item whose Equip request is in flight, to show it as busy. */
  private busyItem: string | null = null;

  /** Builds the page inside `host` and keeps it in step with `rewards`. */
  constructor(host: HTMLElement, private readonly rewards: Rewards, private readonly actions: RewardsPageActions) {
    clearChildren(host);
    this.look = htmlEl('section', { class: 'card', 'aria-label': 'Your look' });
    this.message = htmlEl('p', { class: 'm-0 text-sm text-[#ffb3c0]', role: 'status', hidden: '' });
    this.grids = { flair: grid(), title: grid() };
    this.counts = { flair: htmlEl('span', { class: 'text-sm font-normal text-ink-faint tabular-nums' }), title: htmlEl('span', { class: 'text-sm font-normal text-ink-faint tabular-nums' }) };
    host.append(htmlEl('div', { class: 'mx-auto flex w-full max-w-[760px] flex-col gap-4' }, [
      htmlEl('div', { class: 'flex flex-col gap-1 pt-2' }, [
        htmlEl('h2', { class: 'm-0 text-2xl font-semibold tracking-tight' }, ['Rewards']),
        htmlEl('p', { class: 'm-0 text-sm text-ink-dim' }, ['Earned by playing and winning, never by luck. Rewards change how you look, never how the game plays.']),
      ]),
      this.look,
      this.message,
      ...SECTIONS.map((s) => htmlEl('section', { class: 'card', 'aria-label': s.title }, [
        htmlEl('h3', { class: 'm-0 flex items-baseline justify-between gap-3 text-lg font-semibold' }, [s.title, this.counts[s.kind]]),
        htmlEl('p', { class: 'mt-1 mb-4 text-sm text-ink-faint' }, [s.blurb]),
        this.grids[s.kind],
      ])),
    ]));
    rewards.subscribe((state) => this.render(state));
    this.render(rewards.state);
  }

  /** Reloads the rewards (each time the tab opens). */
  open(): Promise<void> {
    return this.rewards.refresh();
  }

  /** Redraws everything from `state`. */
  private render(state: RewardsState): void {
    this.renderLook(state);
    this.message.hidden = !state.error;
    this.message.textContent = state.error ?? '';
    for (const { kind } of SECTIONS) {
      const items = itemsOfKind(kind);
      this.counts[kind].textContent = `${items.filter((i) => state.owned.has(i.id)).length} of ${items.length}`;
      clearChildren(this.grids[kind]);
      for (const item of items) this.grids[kind].append(this.itemCard(item, state));
    }
  }

  /** The top card: a preview of the player's name with their flair and title, or a sign-in invitation. */
  private renderLook(state: RewardsState): void {
    clearChildren(this.look);
    if (!state.signedIn) {
      const signIn = htmlEl('button', { type: 'button', class: 'btn btn-gold' }, ['Sign in']);
      signIn.addEventListener('click', () => this.actions.onSignIn());
      this.look.append(htmlEl('div', { class: 'flex flex-wrap items-center justify-between gap-3' }, [
        htmlEl('p', { class: 'm-0 max-w-[46ch] text-sm text-ink-dim' }, [
          state.loading ? 'Loading your rewards…'
            : 'Wins against the computer count here as a guest. Sign in to keep them, earn online rewards and show them beside your name.',
        ]),
        ...(state.loading ? [] : [signIn]),
      ]));
      return;
    }
    const flair = flairIcon(state.equipped.flair, 20);
    const title = itemsOfKind('title').find((i) => i.id === state.equipped.title);
    this.look.append(htmlEl('div', { class: 'flex flex-wrap items-center justify-between gap-3' }, [
      htmlEl('div', { class: 'flex flex-col' }, [
        htmlEl('span', { class: 'text-xs font-medium text-ink-faint' }, ['How others see you']),
        htmlEl('span', { class: 'flex items-center gap-2 text-lg font-semibold text-ink' }, [
          state.name ?? '…', ...(flair ? [htmlEl('span', { class: 'inline-flex text-gold' }, [flair])] : []),
        ]),
        htmlEl('span', { class: 'text-sm italic text-gold/90' }, [title?.name ?? 'No title yet']),
      ]),
      htmlEl('dl', { class: 'm-0 grid grid-cols-3 gap-x-5 text-right text-sm tabular-nums' }, [
        stat('Games', state.stats.games_total), stat('Online wins', state.stats.online_wins), stat('Peak rating', state.stats.peak_rating),
      ]),
    ]));
  }

  /** One item: icon or title text, name, what earns it, and either Equip or a progress bar. */
  private itemCard(item: CosmeticItem, state: RewardsState): HTMLElement {
    const owned = state.owned.has(item.id);
    const equipped = state.equipped[item.kind] === item.id;
    const progress = progressOf(item, state.stats, item.stat === 'peak_rating' ? START_RATING : 0);
    const art = item.kind === 'flair'
      ? htmlEl('span', { class: `inline-flex size-10 flex-none items-center justify-center rounded-full ${owned ? 'bg-gold/15 text-gold' : 'bg-white/5 text-ink-faint'}` }, [flairIcon(item.id, 22)!])
      : null;
    const head = htmlEl('div', { class: 'flex min-w-0 items-center gap-3' }, [
      ...(art ? [art] : []),
      htmlEl('div', { class: 'flex min-w-0 flex-col' }, [
        htmlEl('span', { class: `truncate font-medium ${owned ? 'text-ink' : 'text-ink-dim'} ${item.kind === 'title' ? 'italic' : ''}` }, [item.name]),
        htmlEl('span', { class: 'text-xs text-ink-faint' }, [progress.goal]),
      ]),
    ]);

    let foot: HTMLElement;
    if (owned && state.signedIn) {
      const btn = htmlEl('button', {
        type: 'button', class: `btn ${equipped ? '' : 'btn-gold'} py-1 text-sm`,
        'aria-pressed': String(equipped), disabled: this.busyItem === item.id ? '' : undefined,
      }, [equipped ? 'Equipped · remove' : 'Equip']);
      btn.addEventListener('click', () => void this.equip(item, equipped ? null : item.id));
      foot = btn;
    } else if (owned) {
      foot = htmlEl('span', { class: 'text-xs font-medium text-gold' }, ['Unlocked · sign in to equip']);
    } else {
      foot = htmlEl('div', { class: 'flex items-center gap-2 text-xs text-ink-faint tabular-nums' }, [
        lockIcon(),
        htmlEl('span', { class: 'h-1 flex-1 overflow-hidden rounded-full bg-white/8', role: 'progressbar',
          'aria-valuemin': 0, 'aria-valuemax': progress.target, 'aria-valuenow': progress.current, 'aria-label': progress.goal }, [
          htmlEl('span', { class: 'block h-full rounded-full bg-gold/70', style: `width:${Math.round(progress.fraction * 100)}%` }),
        ]),
        htmlEl('span', {}, [`${progress.current} / ${progress.target}`]),
      ]);
    }
    return htmlEl('div', {
      class: `flex flex-col justify-between gap-3 rounded-xl border p-3 ${owned ? 'border-gold/40 bg-gold/5' : 'border-line bg-white/[0.02]'} ${equipped ? 'ring-1 ring-gold' : ''}`,
      'data-item': item.id,
    }, [head, foot]);
  }

  /** Equips (or with null, removes) an item, showing its button as busy meanwhile. */
  private async equip(item: CosmeticItem, itemId: string | null): Promise<void> {
    this.busyItem = item.id;
    this.render(this.rewards.state);
    await this.rewards.equip(item.kind, itemId);
    this.busyItem = null;
    this.render(this.rewards.state);
  }
}

/** The responsive grid the item cards sit in. */
function grid(): HTMLElement {
  return htmlEl('div', { class: 'grid grid-cols-1 gap-3 sm:grid-cols-2' });
}

/** One number in the look card's summary. */
function stat(label: string, value: number): HTMLElement {
  return htmlEl('div', { class: 'flex flex-col' }, [
    htmlEl('dt', { class: 'text-xs text-ink-faint' }, [label]),
    htmlEl('dd', { class: 'm-0 font-semibold text-ink' }, [String(value)]),
  ]);
}

/** A 12 px padlock for locked items. */
function lockIcon(): SVGSVGElement {
  const svg = svgEl('svg', {
    viewBox: '0 0 24 24', width: 12, height: 12, fill: 'none', stroke: 'currentColor', 'stroke-width': 2,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'flex-none',
  });
  svgEl('path', { d: ICON_LOCK }, svg);
  return svg;
}
