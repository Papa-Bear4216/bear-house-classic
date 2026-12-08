// Shopping list tabs. Hermes, voice capture, and older rows have used other
// labels (General, Personal, groceries). Every item still has to land on
// exactly one of these four or it disappears from the list.

export const SHOPPING_CATEGORIES = ['Groceries', 'Household', 'School', 'Other'] as const;
export type ShoppingCategory = (typeof SHOPPING_CATEGORIES)[number];

const KEYWORDS: Record<Exclude<ShoppingCategory, 'Other'>, readonly string[]> = {
  Groceries: ['milk', 'eggs', 'bread', 'produce', 'meat', 'chicken', 'cheese', 'fruit', 'vegetable', 'snack', 'cereal', 'juice', 'coffee', 'rice', 'pasta'],
  Household: ['soap', 'detergent', 'tide', 'paper towel', 'toilet paper', 'trash bag', 'cleaner', 'bleach', 'batteries', 'light bulb', 'filter'],
  School: ['notebook', 'pencil', 'folder', 'backpack', 'glue', 'crayon', 'binder', 'homework'],
};

// Exact labels, including ones the tools used to offer that are not tabs.
// Personal-care items belong with household supplies.
const ALIASES: Record<string, ShoppingCategory> = {
  grocery: 'Groceries',
  groceries: 'Groceries',
  food: 'Groceries',
  produce: 'Groceries',
  household: 'Household',
  home: 'Household',
  cleaning: 'Household',
  personal: 'Household',
  toiletries: 'Household',
  hygiene: 'Household',
  school: 'School',
  'school supplies': 'School',
  other: 'Other',
};

function categoryKey(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim().toLowerCase();
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  return '';
}

function guessFromName(itemName: string): ShoppingCategory | null {
  const lower = itemName.toLowerCase();
  for (const cat of ['Groceries', 'Household', 'School'] as const) {
    if (KEYWORDS[cat].some((kw) => lower.includes(kw))) return cat;
  }
  return null;
}

/** Map any stored or model-supplied category onto one shopping tab. */
export function normalizeShoppingCategory(raw: unknown, itemName = ''): ShoppingCategory {
  const key = categoryKey(raw);
  const exact = ALIASES[key];
  if (exact) return exact;
  if (key.startsWith('grocer')) return 'Groceries';
  if (key.startsWith('household') || key.startsWith('personal')) return 'Household';
  if (key.startsWith('school')) return 'School';
  if (key.startsWith('other')) return 'Other';
  const name = typeof itemName === 'string' ? itemName : '';
  return guessFromName(name) ?? 'Other';
}

/** Keyword guess for the add form. Unrecognized names stay on the open tab. */
export function guessShoppingCategory(itemName: string, fallback: ShoppingCategory = 'Other'): ShoppingCategory {
  return guessFromName(itemName) ?? fallback;
}

export interface ShoppingListLike {
  name?: unknown;
  text?: unknown;
  category?: unknown;
  completed?: unknown;
  bought?: unknown;
  deletedAt?: unknown;
}

function itemLabel(item: ShoppingListLike): string {
  if (typeof item.name === 'string' && item.name.trim()) return item.name;
  if (typeof item.text === 'string') return item.text;
  return '';
}

export function shoppingTabFor(item: ShoppingListLike | null | undefined): ShoppingCategory {
  if (!item) return 'Other';
  return normalizeShoppingCategory(item.category, itemLabel(item));
}

/** Same "still to buy" rule for the dashboard badge and the tab counts. */
export function isUnpurchasedShoppingItem(item: unknown): boolean {
  if (!item || typeof item !== 'object') return false;
  const row = item as ShoppingListLike;
  if (row.deletedAt) return false;
  if (row.completed === true || row.bought === true) return false;
  return true;
}

export function unpurchasedShoppingItems<T>(items: readonly T[]): T[] {
  return items.filter((item) => isUnpurchasedShoppingItem(item));
}
