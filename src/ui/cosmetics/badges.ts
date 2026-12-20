/**
 * Small DOM pieces that show a player's equipped cosmetics wherever their
 * name appears: the flair badge beside a name and the title under it. Both
 * render nothing for an unknown or empty id, so a profile read before the
 * cosmetics migration (or an item retired later) simply shows no badge.
 */
import { itemById } from '../../cosmetics/catalog';
import { htmlEl, svgEl } from '../dom';

/**
 * The flair's icon as an inline SVG, `size` CSS pixels square, in gold.
 * Returns null when `itemId` names no flair.
 */
export function flairIcon(itemId: string | null | undefined, size = 16): SVGSVGElement | null {
  const item = itemById(itemId);
  if (!item || item.kind !== 'flair' || !item.icon) return null;
  const svg = svgEl('svg', {
    viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'flex-none',
  });
  svgEl('path', { d: item.icon }, svg);
  return svg;
}

/**
 * A gold flair badge for beside a player's name, with the flair's name as
 * its tooltip and accessible label, or null when `itemId` names no flair.
 */
export function flairBadge(itemId: string | null | undefined, size = 16): HTMLElement | null {
  const icon = flairIcon(itemId, size);
  if (!icon) return null;
  const name = itemById(itemId)!.name;
  return htmlEl('span', { class: 'inline-flex flex-none text-gold', title: name, role: 'img', 'aria-label': `Flair: ${name}` }, [icon]);
}

/** The title's text (e.g. "Well Keeper"), or null when `itemId` names no title. */
export function titleText(itemId: string | null | undefined): string | null {
  const item = itemById(itemId);
  return item && item.kind === 'title' ? item.name : null;
}

/** A small italic gold line with the player's title, or null when they show none. */
export function titleLine(itemId: string | null | undefined): HTMLElement | null {
  const text = titleText(itemId);
  return text ? htmlEl('span', { class: 'text-xs italic text-gold/90' }, [text]) : null;
}
