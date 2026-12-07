import { describe, expect, it } from 'vitest';

describe('CI failure probe', () => {
  it('fails on purpose to check failure artifacts reach GitHub', () => {
    document.body.innerHTML = '<h1>CI failure probe</h1>';
    expect(1).toBe(2);
  });
});
