// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MobileActionWheel from './MobileActionWheel';
import { buttonByLabel, buttonByText, click, renderEl, setupHarness, teardownHarness, type Harness } from '@/test/renderHarness';

let h: Harness;
const onNav = vi.fn();

const adultProps = {
  suggestion: { module: 'promises', title: 'Keep a promise close', reason: 'One promise is due today' },
  isChild: false,
  onNav,
};
const childProps = {
  suggestion: { module: 'rewards', title: 'Check your rewards', reason: 'You earned stars this week' },
  isChild: true,
  onNav,
};

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.restoreAllMocks();
});

describe('MobileActionWheel', () => {
  it('renders the suggestion and opens the wheel', async () => {
    await renderEl(h, createElement(MobileActionWheel, adultProps as any));
    expect(h.host.textContent).toContain('Keep a promise close');
    expect(h.host.textContent).toContain('One promise is due today');
    await click(buttonByLabel(h.host, 'Open your action wheel'));
    expect(document.body.textContent).toContain('What feels right next?');
    expect(document.querySelector('button[aria-label="Promises, suggested"]')).toBeTruthy();
    expect(document.body.textContent).toContain('Suggested because one promise is due today');
  });

  it('offers adult actions and navigates on Go', async () => {
    await renderEl(h, createElement(MobileActionWheel, adultProps as any));
    await click(buttonByLabel(h.host, 'Open your action wheel'));
    const dialog = document.body;
    expect(dialog.textContent).toContain('Chores');
    expect(dialog.textContent).toContain('Plans');
    expect(dialog.textContent).toContain('Promises');
    expect(dialog.textContent).toContain('Check-in');
    await act(async () => {
      (document.querySelector('button[aria-label="Chores"]') as HTMLButtonElement)?.click();
    });
    expect(document.body.textContent).toContain('Go to Chores');
    await act(async () => {
      (Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('Go to Chores')) as HTMLButtonElement)?.click();
    });
    expect(onNav).toHaveBeenCalledWith('household');
  });

  it('offers child actions with the recommended reward selected', async () => {
    await renderEl(h, createElement(MobileActionWheel, childProps as any));
    await click(buttonByLabel(h.host, 'Open your action wheel'));
    expect(document.querySelector('button[aria-label="Rewards, suggested"]')).toBeTruthy();
    expect(document.body.textContent).toContain('Family');
    expect(document.body.textContent).toContain('Kids');
    expect(document.body.textContent).not.toContain('Check-in');
    await act(async () => {
      (Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('Go to Rewards')) as HTMLButtonElement)?.click();
    });
    expect(onNav).toHaveBeenCalledWith('rewards');
  });

  it('moves selection with arrow keys and confirms with Enter', async () => {
    await renderEl(h, createElement(MobileActionWheel, adultProps as any));
    await click(buttonByLabel(h.host, 'Open your action wheel'));
    const promisesBtn = document.querySelector('button[aria-label="Promises, suggested"]') as HTMLButtonElement;
    await act(async () => {
      promisesBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(document.body.textContent).toContain('Go to Check-in');
    await act(async () => {
      (document.querySelector('button[aria-label="Check-in"]') as HTMLButtonElement)?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      );
    });
    expect(onNav).toHaveBeenCalledWith('emotions');
  });

  it('falls back to the first action when the suggestion matches nothing', async () => {
    await renderEl(h, createElement(MobileActionWheel, { ...adultProps, suggestion: { module: 'unknown', title: 'Something', reason: 'No match' } } as any));
    await click(buttonByLabel(h.host, 'Open your action wheel'));
    expect(document.querySelector('button[aria-label="Chores, suggested"]')).toBeTruthy();
  });
});
