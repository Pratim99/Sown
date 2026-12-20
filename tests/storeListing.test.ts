/**
 * The store listing text in store/listing.md is pasted straight into App
 * Store Connect and the Google Play Console, which refuse text over their
 * limits. Every "### Field [N]" heading states its limit; this checks the
 * text under it fits, so an edit can't break the next store upload.
 * It also checks the privacy policy is bundled and covers account deletion.
 */
import { describe, expect, it } from 'vitest';
import listing from '../store/listing.md?raw';
import page from '../public/privacy.html?raw';

/** The "### Field [limit]" sections of the listing: name, limit and text. */
function sections(markdown: string): { name: string; limit: number; text: string }[] {
  const out: { name: string; limit: number; text: string }[] = [];
  const parts = markdown.split(/^### /m).slice(1);
  for (const part of parts) {
    const [heading, ...rest] = part.split('\n');
    const match = /^(.*?)\s*\[(\d+)\]\s*$/.exec(heading);
    if (!match) continue;
    const text = rest.join('\n').split(/^#{2,3} /m)[0].trim();
    out.push({ name: match[1], limit: Number(match[2]), text });
  }
  return out;
}

describe('store listing', () => {
  const fields = sections(listing);

  it('has the fields both stores ask for', () => {
    expect(fields.map((f) => f.name)).toEqual(expect.arrayContaining([
      'Name', 'Subtitle (App Store)', 'Short description (Google Play)', 'Keywords (App Store)', 'Description',
    ]));
  });

  it.each(fields.map((f) => [f.name, f] as const))('%s fits its limit and is not empty', (_name, field) => {
    expect(field.text.length).toBeGreaterThan(0);
    expect(field.text.length).toBeLessThanOrEqual(field.limit);
  });
});

describe('privacy policy page', () => {
  it('has the account deletion section the Play data safety form links to', () => {
    expect(listing).toContain('privacy.html#deleting-your-account');
    expect(page).toContain('id="deleting-your-account"');
  });

  it('loads no scripts (it must open anywhere, offline in the app included)', () => {
    expect(page).not.toMatch(/<script/i);
  });
});
