import { describe, expect, it } from 'vitest';
import { formatBuildStamp, getBuildStamp } from '../../src/ui/buildInfo';

describe('buildInfo', () => {
  it('formats version and commit sha into the expected build stamp', () => {
    expect(formatBuildStamp('0.1.0', 'a1b2c3d')).toBe('Build v0.1.0 · a1b2c3d');
    expect(formatBuildStamp('0.1.0', 'dev')).toBe('Build v0.1.0 · dev');
  });

  it('normalizes whitespace, leading v prefixes, and empty inputs safely', () => {
    expect(formatBuildStamp(' v1.2.3 ', ' 9f8e7d6 ')).toBe('Build v1.2.3 · 9f8e7d6');
    expect(formatBuildStamp('', '')).toBe('Build v0.0.0 · dev');
  });

  it('reads build-time injected globals via getBuildStamp', () => {
    expect(getBuildStamp()).toMatch(/^Build v\d+\.\d+\.\d+ · ([0-9a-f]{7}|dev)$/);
  });
});
