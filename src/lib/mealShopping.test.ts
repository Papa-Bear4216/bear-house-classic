import { describe, expect, it } from 'vitest';
import { defaultPlan } from '@/components/familyos/sections/mealPlannerShared';
import { applyWeekSuggestions, planMealShopping } from './mealShopping';

describe('meal shopping', () => {
  it('subtracts the pantry and skips items already on the list', () => {
    const plan = defaultPlan();
    plan.Tuesday.Dinner = 'Tacos';
    plan.Tuesday.cookedIngredients = {
      Dinner: [
        { name: 'Eggs', quantity: 6, unit: 'pcs' },
        { name: 'Milk', quantity: 1, unit: 'gal' },
        { name: 'Tortillas', quantity: 8, unit: '' },
      ],
    };
    plan.Wednesday.Lunch = 'Soup';
    const shop = planMealShopping(
      plan,
      [
        { name: 'Eggs', quantity: 4, unit: 'pcs' },
        { name: 'Milk', quantity: 1, unit: 'gal' },
      ],
      [{ id: 'old', name: 'tortillas', quantity: '12', completed: false }],
      ['Tuesday', 'Wednesday'],
      () => 'new-id',
    );
    expect(shop.report.added.map((item) => item.name)).toEqual(['Eggs']);
    expect(shop.report.added[0].quantity).toBe(2);
    expect(shop.report.covered).toContain('Milk');
    expect(shop.report.already).toEqual(['tortillas']);
    expect(shop.report.missingRecipes).toEqual(['Wednesday Lunch "Soup"']);
    expect(shop.next?.[0]).toMatchObject({ name: 'Eggs', category: 'Groceries', quantity: '2 pcs' });
  });

  it('keeps ingredient lists when a whole-week suggestion includes them', () => {
    const next = applyWeekSuggestions(defaultPlan(), {
      Monday: {
        Dinner: {
          name: 'Tacos',
          ingredients: [{ name: 'Tortillas', quantity: 8, unit: '' }],
          steps: ['Warm the tortillas'],
        },
      },
    });
    expect(next.Monday.Dinner).toBe('Tacos');
    expect(next.Monday.cookedIngredients?.Dinner).toEqual([{ name: 'Tortillas', quantity: 8, unit: '' }]);
  });
});
