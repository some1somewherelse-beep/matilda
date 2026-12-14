import { describe, expect, it } from 'vitest';
import { suggestSpeed } from '../../components/SpeedTest';

describe('suggestSpeed', () => {
  it('starts a little above page speed when understanding is good', () => {
    expect(suggestSpeed(232, 3)).toBe(260);
    expect(suggestSpeed(250, 3)).toBe(280);
    expect(suggestSpeed(278, 3)).toBe(300);
    expect(suggestSpeed(463, 3)).toBe(500);
    expect(suggestSpeed(556, 3)).toBe(600);
    expect(suggestSpeed(380, 3)).toBe(400);
    expect(suggestSpeed(150, 3)).toBe(200);
    expect(suggestSpeed(1200, 3)).toBe(1000);
  });
  it('never suggests far above the measured speed', () => {
    for (let w = 200; w <= 900; w += 7) expect(suggestSpeed(w, 3)).toBeLessThanOrEqual(Math.max(200, w * 1.2));
  });
  it('steps down when details were missed', () => {
    expect(suggestSpeed(380, 2)).toBe(380);
    expect(suggestSpeed(380, 1)).toBe(320);
    expect(suggestSpeed(150, 0)).toBe(200);
  });
});
