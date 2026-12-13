import { describe, expect, it } from 'vitest';
import { suggestSpeed } from '../../components/SpeedTest';

describe('suggestSpeed', () => {
  it('starts a little above page speed when understanding is good', () => {
    expect(suggestSpeed(250, 3)).toBe(400);
    expect(suggestSpeed(380, 3)).toBe(600);
    expect(suggestSpeed(150, 3)).toBe(200);
    expect(suggestSpeed(1200, 3)).toBe(1000);
  });
  it('steps down when details were missed', () => {
    expect(suggestSpeed(380, 2)).toBe(400);
    expect(suggestSpeed(380, 1)).toBe(200);
    expect(suggestSpeed(150, 0)).toBe(200);
  });
});
