import {
  DAYS,
  MEALS,
  type Day,
  type MealType,
  type WeekPlan,
} from '@/components/familyos/sections/mealPlannerShared';
import { findNearMatch, normalizeLabel } from './hermesDedupe';
import { normalizeShoppingCategory } from './shoppingCategories';

export interface IngredientLine {
  name: string;
  quantity: number;
  unit: string;
}

export interface MealShopReport {
  added: IngredientLine[];
  updated: { name: string; quantity: string }[];
  already: string[];
  covered: string[];
  missingRecipes: string[];
  summary: string;
}

const UNIT_ALIASES: Record<string, string> = {
  pc: 'count', pcs: 'count', ct: 'count', count: 'count', ea: 'count', each: 'count',
};

function unitKey(unit: string): string {
  const cleaned = unit.trim().toLowerCase();
  return UNIT_ALIASES[cleaned] || cleaned;
}

export function unitsCompatible(a: string, b: string): boolean {
  const x = unitKey(a);
  const y = unitKey(b);
  if (!x || !y) return true;
  return x === y;
}

export function normalizeIngredients(raw: unknown): IngredientLine[] {
  if (!Array.isArray(raw)) return [];
  const out: IngredientLine[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const name = String(row.name || row.item || '').trim();
    if (!name) continue;
    const quantity = typeof row.quantity === 'number'
      ? row.quantity
      : Number.parseFloat(String(row.quantity ?? row.qty ?? '1'));
    out.push({
      name,
      quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
      unit: String(row.unit || '').trim(),
    });
  }
  return out;
}

export function aggregateIngredients(needed: IngredientLine[]): IngredientLine[] {
  const buckets: IngredientLine[] = [];
  for (const item of needed) {
    const found = buckets.find((bucket) =>
      normalizeLabel(bucket.name) === normalizeLabel(item.name) && unitsCompatible(bucket.unit, item.unit));
    if (found) {
      found.quantity = Math.round((found.quantity + item.quantity) * 100) / 100;
      if (!found.unit && item.unit) found.unit = item.unit;
    } else {
      buckets.push({ ...item });
    }
  }
  return buckets;
}

export function shortfallAgainstPantry(
  pantry: { name: string; quantity: number; unit?: string }[],
  needed: IngredientLine[],
): { buy: IngredientLine[]; covered: string[] } {
  const buy: IngredientLine[] = [];
  const covered: string[] = [];
  for (const item of aggregateIngredients(needed)) {
    const onHand = pantry
      .filter((row) => normalizeLabel(row.name) === normalizeLabel(item.name) && unitsCompatible(row.unit || '', item.unit))
      .reduce((sum, row) => sum + (Number(row.quantity) || 0), 0);
    const remaining = Math.round((item.quantity - onHand) * 100) / 100;
    if (remaining > 0) buy.push({ ...item, quantity: remaining });
    else covered.push(item.name);
  }
  return { buy, covered };
}

function quantityText(item: IngredientLine): string {
  const qty = Number.isInteger(item.quantity) ? String(item.quantity) : String(item.quantity);
  return item.unit ? `${qty} ${item.unit}` : qty;
}

function parsedQuantity(value: unknown): number | null {
  const match = String(value ?? '').match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const n = Number.parseFloat(match[0]);
  return Number.isFinite(n) ? n : null;
}

export interface ShoppingRow {
  id?: string;
  name?: string;
  quantity?: string;
  category?: string;
  completed?: boolean;
  deletedAt?: number;
  [key: string]: unknown;
}

export function mergeShoppingNeeds(
  existing: ShoppingRow[],
  buy: IngredientLine[],
  makeId: () => string,
): { next: ShoppingRow[]; added: IngredientLine[]; updated: { name: string; quantity: string }[]; already: string[] } {
  const next = existing.map((row) => ({ ...row }));
  const open = next.filter((row) => !row.completed && !row.deletedAt);
  const added: IngredientLine[] = [];
  const updated: { name: string; quantity: string }[] = [];
  const already: string[] = [];
  for (const item of buy) {
    const hit = findNearMatch(open, item.name, (row) => String(row.name || ''));
    if (!hit) {
      const row: ShoppingRow = {
        id: makeId(),
        createdAt: Date.now(),
        completed: false,
        source: 'meal_planner',
        name: item.name,
        category: normalizeShoppingCategory('Groceries', item.name),
        quantity: quantityText(item),
        assignedTo: 'General',
      };
      next.unshift(row);
      open.unshift(row);
      added.push(item);
      continue;
    }
    const have = parsedQuantity(hit.quantity);
    if (have == null || item.quantity > have) {
      hit.quantity = quantityText(item);
      updated.push({ name: String(hit.name || item.name), quantity: quantityText(item) });
    } else {
      already.push(String(hit.name || item.name));
    }
  }
  return { next, added, updated, already };
}

export function mealsMissingRecipes(plan: WeekPlan, days: string[]): string[] {
  const missing: string[] = [];
  for (const day of days) {
    if (!DAYS.includes(day as Day)) continue;
    const slot = plan[day as Day];
    if (!slot) continue;
    for (const meal of MEALS) {
      const name = String(slot[meal] || '').trim();
      const ingredients = slot.cookedIngredients?.[meal];
      if (name && (!ingredients || ingredients.length === 0)) missing.push(`${day} ${meal} "${name}"`);
    }
  }
  return missing;
}

export function ingredientsForDays(plan: WeekPlan, days: string[]): IngredientLine[] {
  const rows: IngredientLine[] = [];
  for (const day of days) {
    if (!DAYS.includes(day as Day)) continue;
    const slot = plan[day as Day];
    if (!slot) continue;
    for (const meal of MEALS) {
      const ingredients = slot.cookedIngredients?.[meal];
      if (ingredients?.length) rows.push(...normalizeIngredients(ingredients));
    }
  }
  return rows;
}

export function describeMealShop(report: Omit<MealShopReport, 'summary'>): string {
  const parts: string[] = [];
  if (report.added.length) {
    parts.push(`Added ${report.added.length}: ${report.added.map((item) => `${item.name} (${quantityText(item)})`).join(', ')}`);
  }
  if (report.updated.length) {
    parts.push(`Updated ${report.updated.length}: ${report.updated.map((item) => `${item.name} → ${item.quantity}`).join(', ')}`);
  }
  if (report.already.length) parts.push(`Already on the list: ${report.already.join(', ')}`);
  if (report.covered.length) parts.push(`Pantry covers: ${report.covered.join(', ')}`);
  if (report.missingRecipes.length) {
    parts.push(`No ingredient list yet: ${report.missingRecipes.join(', ')}`);
  }
  if (!parts.length) parts.push('No planned meals in that range.');
  return parts.join('. ') + '.';
}

export function planMealShopping(
  plan: WeekPlan,
  pantry: { name: string; quantity: number; unit?: string }[],
  shopping: ShoppingRow[],
  days: string[],
  makeId: () => string,
): { next: ShoppingRow[] | null; report: MealShopReport } {
  const needed = ingredientsForDays(plan, days);
  const { buy, covered } = shortfallAgainstPantry(pantry, needed);
  const merged = mergeShoppingNeeds(shopping, buy, makeId);
  const missingRecipes = mealsMissingRecipes(plan, days);
  const body = {
    added: merged.added,
    updated: merged.updated,
    already: merged.already,
    covered,
    missingRecipes,
  };
  const changed = merged.added.length > 0 || merged.updated.length > 0;
  return {
    next: changed ? merged.next : null,
    report: { ...body, summary: describeMealShop(body) },
  };
}

interface SuggestedSlot {
  name?: string;
  description?: string;
  time?: string;
  difficulty?: 'Easy' | 'Medium' | 'Hard';
  servings?: number;
  ingredients?: unknown;
  steps?: unknown;
}

function asSlot(value: unknown): { name: string; detail: SuggestedSlot } | { name: string } | null {
  if (typeof value === 'string') {
    const name = value.trim();
    return name ? { name } : null;
  }
  if (!value || typeof value !== 'object') return null;
  const slot = value as SuggestedSlot;
  const name = String(slot.name || '').trim();
  if (!name) return null;
  return { name, detail: slot };
}

/** Apply a Suggest-Whole-Week payload. String names still work; objects keep ingredients. */
export function applyWeekSuggestions(plan: WeekPlan, raw: unknown): WeekPlan {
  const next: WeekPlan = { ...plan };
  if (!raw || typeof raw !== 'object') return next;
  const source = raw as Record<string, unknown>;
  for (const day of DAYS) {
    const dayRaw = source[day];
    if (!dayRaw || typeof dayRaw !== 'object') continue;
    const dayPlan = { ...next[day] };
    const meals = dayRaw as Record<string, unknown>;
    for (const meal of MEALS) {
      const parsed = asSlot(meals[meal]);
      if (!parsed) continue;
      dayPlan[meal] = parsed.name;
      if ('detail' in parsed) {
        const ingredients = normalizeIngredients(parsed.detail.ingredients);
        if (ingredients.length) {
          dayPlan.cookedIngredients = { ...dayPlan.cookedIngredients, [meal]: ingredients };
          const steps = Array.isArray(parsed.detail.steps)
            ? parsed.detail.steps.map((step) => String(step)).filter(Boolean).slice(0, 8)
            : [];
          const difficulty = parsed.detail.difficulty === 'Medium' || parsed.detail.difficulty === 'Hard'
            ? parsed.detail.difficulty
            : 'Easy';
          dayPlan.recipeDetail = {
            ...dayPlan.recipeDetail,
            [meal]: {
              description: String(parsed.detail.description || ''),
              time: String(parsed.detail.time || ''),
              difficulty,
              servings: typeof parsed.detail.servings === 'number' && parsed.detail.servings > 0 ? parsed.detail.servings : 4,
              steps,
            },
          };
        }
      }
    }
    next[day] = dayPlan;
  }
  return next;
}

export function isMealType(value: string): value is MealType {
  return (MEALS as readonly string[]).includes(value);
}

export function isDayName(value: string): value is Day {
  return (DAYS as readonly string[]).includes(value);
}
