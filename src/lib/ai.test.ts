import { describe, expect, it } from 'vitest';
import { retryDelay } from './ai';

describe('retryDelay', () => {
  it('reads Google RetryInfo', () => {
    expect(retryDelay({ error: { details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure' }, { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '27.4s' }] } })).toBe(27400);
    expect(retryDelay({ error: { message: 'x' } })).toBeNull();
    expect(retryDelay(null)).toBeNull();
  });
});
