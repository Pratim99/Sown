/**
 * The "bead landed" tap: a short vibration in browsers that can vibrate,
 * nothing (and no error) in those that can't or refuse.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { beadTap } from '../../src/platform/haptics';

describe('beadTap in a browser', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('vibrates briefly where the browser can', () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    beadTap();
    expect(vibrate).toHaveBeenCalledOnce();
    const [ms] = vibrate.mock.calls[0] as unknown as [number];
    expect(ms).toBeGreaterThan(0);
    expect(ms).toBeLessThanOrEqual(15);
  });

  it('does nothing where the browser cannot vibrate', () => {
    vi.stubGlobal('navigator', {});
    expect(() => beadTap()).not.toThrow();
  });

  it('swallows a browser that refuses to vibrate', () => {
    vi.stubGlobal('navigator', { vibrate: () => { throw new Error('not allowed'); } });
    expect(() => beadTap()).not.toThrow();
  });
});
