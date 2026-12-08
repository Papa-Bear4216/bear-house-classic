import { describe, expect, it } from 'vitest';
import {
  SHOPPING_CATEGORIES,
  guessShoppingCategory,
  isUnpurchasedShoppingItem,
  normalizeShoppingCategory,
  shoppingTabFor,
  unpurchasedShoppingItems,
} from './shoppingCategories';

describe('normalizeShoppingCategory', () => {
  it('keeps a real tab, ignoring case and surrounding space', () => {
    expect(normalizeShoppingCategory(' GROCERIES ')).toBe('Groceries');
    expect(normalizeShoppingCategory('household')).toBe('Household');
    expect(normalizeShoppingCategory('School')).toBe('School');
    expect(normalizeShoppingCategory('other')).toBe('Other');
  });

  it('sends Personal and blank labels to a tab, and guesses from the name', () => {
    expect(normalizeShoppingCategory('Personal', 'Shampoo')).toBe('Household');
    expect(normalizeShoppingCategory('General', 'TEST gemini check')).toBe('Other');
    expect(normalizeShoppingCategory('', 'bread')).toBe('Groceries');
    expect(normalizeShoppingCategory(undefined, 'Oat milk')).toBe('Groceries');
    expect(normalizeShoppingCategory('school', 'Calculator')).toBe('School');
  });

  it('does not override an explicit Other just because the name sounds like groceries', () => {
    expect(normalizeShoppingCategory('Other', 'milk')).toBe('Other');
  });

  it('only returns one of the four tabs', () => {
    const samples = ['', 'General', 'Personal', 'nope', 'GROCERIES', 'school supplies', undefined, 3];
    for (const sample of samples) {
      expect(SHOPPING_CATEGORIES).toContain(normalizeShoppingCategory(sample, 'milk'));
    }
  });
});

describe('guessShoppingCategory', () => {
  it('moves a keyword match off the open tab and leaves everything else there', () => {
    expect(guessShoppingCategory('Tide Pods', 'Groceries')).toBe('Household');
    expect(guessShoppingCategory('Mystery box', 'School')).toBe('School');
  });
});

describe('shopping list membership', () => {
  const items = [
    { name: 'TEST gemini check', category: 'General', completed: false },
    { name: 'Milk', category: 'groceries', completed: false },
    { name: 'Shampoo', category: 'Personal', completed: false },
    { name: 'Calculator', category: 'school', completed: false },
    { name: 'Widget', completed: false },
    { name: 'Eggs', category: 'Groceries', completed: true },
    { name: 'Bread', category: 'Groceries', bought: true },
    { name: 'Gone', category: 'Other', deletedAt: 1, completed: false },
  ];

  it('puts every unpurchased item in exactly one tab', () => {
    const needed = unpurchasedShoppingItems(items);
    expect(needed.map((item) => item.name)).toEqual([
      'TEST gemini check', 'Milk', 'Shampoo', 'Calculator', 'Widget',
    ]);
    for (const item of needed) {
      const tabs = SHOPPING_CATEGORIES.filter((cat) => shoppingTabFor(item) === cat);
      expect(tabs).toHaveLength(1);
    }
    const counted = SHOPPING_CATEGORIES.reduce(
      (sum, cat) => sum + needed.filter((item) => shoppingTabFor(item) === cat).length,
      0,
    );
    expect(counted).toBe(needed.length);
  });

  it('treats completed, bought, and deleted rows as not to-buy', () => {
    expect(isUnpurchasedShoppingItem({ completed: true })).toBe(false);
    expect(isUnpurchasedShoppingItem({ bought: true })).toBe(false);
    expect(isUnpurchasedShoppingItem({ deletedAt: 5, completed: false })).toBe(false);
    expect(isUnpurchasedShoppingItem({ completed: false, bought: false })).toBe(true);
    expect(isUnpurchasedShoppingItem(null)).toBe(false);
  });
});
