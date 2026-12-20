/**
 * The "Unlocked!" card: slides up at the bottom of the screen when the
 * player earns rewards, naming each new item. "See rewards" opens the
 * Rewards tab; the card closes itself after a few seconds, or on "Close".
 * Several unlocks at once share one card.
 */
import { itemById } from '../../cosmetics/catalog';
import { animateEl } from '../board/motion';
import { clearChildren, htmlEl } from '../dom';
import { flairIcon } from './badges';

/** How long the card stays up. */
const SHOW_MS = 9000;

/** Items named on the card before the rest are summed up as "and N more". */
const MAX_LISTED = 3;

/** The unlock announcement card. */
export class UnlockToast {
  private readonly root: HTMLElement;
  private readonly list: HTMLElement;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;

  /** Builds the hidden card inside `host`; `onView` is called by "See rewards". */
  constructor(host: HTMLElement, onView: () => void) {
    this.list = htmlEl('ul', { class: 'm-0 flex list-none flex-col gap-1.5 p-0' });
    const view = htmlEl('button', { type: 'button', class: 'btn btn-gold py-1 text-sm' }, ['See rewards']);
    view.addEventListener('click', () => {
      this.hide();
      onView();
    });
    const close = htmlEl('button', { type: 'button', class: 'btn py-1 text-sm' }, ['Close']);
    close.addEventListener('click', () => this.hide());
    this.root = htmlEl('div', {
      class: 'card fixed inset-x-0 bottom-4 z-50 mx-auto w-[min(360px,calc(100vw-24px))] border border-gold/50 shadow-2xl',
      role: 'status', 'aria-live': 'polite', hidden: '',
    }, [
      htmlEl('p', { class: 'm-0 mb-2 text-xs font-semibold tracking-[0.14em] text-gold uppercase' }, ['Unlocked!']),
      this.list,
      htmlEl('div', { class: 'mt-3 flex justify-end gap-2' }, [close, view]),
    ]);
    host.append(this.root);
  }

  /** Shows the card for the items `ids` (unknown ids are skipped). */
  show(ids: string[]): void {
    const items = ids.map((id) => itemById(id)).filter((item) => item !== null);
    if (items.length === 0) return;
    clearChildren(this.list);
    for (const item of items.slice(0, MAX_LISTED)) {
      const icon = flairIcon(item.id, 20);
      this.list.append(htmlEl('li', { class: 'flex items-center gap-2.5' }, [
        htmlEl('span', { class: 'inline-flex size-8 flex-none items-center justify-center rounded-full bg-gold/15 text-gold' }, icon ? [icon] : ['“”']),
        htmlEl('span', { class: 'flex flex-col' }, [
          htmlEl('span', { class: `font-medium text-ink ${item.kind === 'title' ? 'italic' : ''}` }, [item.name]),
          htmlEl('span', { class: 'text-xs text-ink-faint' }, [item.kind === 'flair' ? 'New flair' : 'New title']),
        ]),
      ]));
    }
    if (items.length > MAX_LISTED) {
      this.list.append(htmlEl('li', { class: 'text-sm text-ink-dim' }, [`and ${items.length - MAX_LISTED} more`]));
    }
    this.root.hidden = false;
    void animateEl(this.root, { opacity: [0, 1], transform: ['translateY(16px)', 'none'] }, { duration: 0.3 });
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.hide(), SHOW_MS);
  }

  /** Hides the card. */
  hide(): void {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = null;
    this.root.hidden = true;
  }
}
