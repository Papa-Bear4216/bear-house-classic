import { describe, expect, it } from 'vitest';
import { findNearMatch, isNearMatch } from './hermesDedupe';

describe('near-match dedupe', () => {
  it('treats TEST Soccer and test soccer as the same item', () => {
    expect(isNearMatch('TEST Soccer', 'test soccer')).toBe(true);
    expect(isNearMatch('TEST Soccer', 'piano lesson')).toBe(false);
    const items = [{ name: 'TEST Soccer' }, { name: 'Groceries' }];
    expect(findNearMatch(items, 'test soccer', (item) => item.name)?.name).toBe('TEST Soccer');
  });
});
