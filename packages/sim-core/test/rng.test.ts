import { describe, expect, it } from 'vitest';
import { mulberry32Step, nextInt, nextRandom } from '../src/rng/mulberry32.js';

describe('Mulberry32 deterministic PRNG', () => {
  it('produces identical sequences for the same seed', () => {
    const a = { rngState: 42 };
    const b = { rngState: 42 };

    const seqA = Array.from({ length: 20 }, () => nextRandom(a));
    const seqB = Array.from({ length: 20 }, () => nextRandom(b));

    expect(seqA).toEqual(seqB);
    expect(a.rngState).toBe(b.rngState);
  });

  it('produces different sequences for different seeds', () => {
    const a = { rngState: 1 };
    const b = { rngState: 2 };

    expect(nextRandom(a)).not.toBe(nextRandom(b));
  });

  it('always returns values in [0, 1) and nextInt in [min, max]', () => {
    const state = { rngState: 123456 };
    for (let i = 0; i < 500; i++) {
      const { value, nextState } = mulberry32Step(state.rngState);
      state.rngState = nextState;
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);

      const n = nextInt(state, 3, 7);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(7);
      expect(Number.isInteger(n)).toBe(true);
    }
  });
});
