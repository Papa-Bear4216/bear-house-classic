// Shared jsdom render harness for Bear House Classic component tests.
// Follows the App.test.ts pattern: createRoot into a host div, act() around
// renders and interactions, unmount in afterEach. Not a test file itself
// (vitest include is only *.test.ts).
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { vi } from 'vitest';

export interface Harness {
  host: HTMLDivElement;
  root: Root;
}

export function setupHarness(): Harness {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // jsdom lacks these; several components call them unconditionally.
  (Element.prototype as any).scrollIntoView = () => {};
  (Element.prototype as any).scrollTo = () => {};
  if (typeof window.matchMedia !== 'function') {
    (window as any).matchMedia = () => ({
      matches: false,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  return { host, root };
}

export async function teardownHarness(h: Harness): Promise<void> {
  await act(async () => h.root.unmount());
  h.host.remove();
  vi.unstubAllGlobals();
}

export async function renderEl(h: Harness, el: ReactElement): Promise<void> {
  await act(async () => {
    h.root.render(el);
  });
  // Flush pending effects / promise resolutions from useEffect fetches.
  await act(async () => {});
}

export async function rerenderEl(h: Harness, el: ReactElement): Promise<void> {
  await renderEl(h, el);
}

export function el(html: string): ReactElement {
  return createElement('div', { dangerouslySetInnerHTML: { __html: html } });
}

/** Find a button by its aria-label. Throws if absent. */
export function buttonByLabel(host: HTMLElement, label: string): HTMLButtonElement {
  const found = host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
  if (!found) throw new Error(`button with aria-label "${label}" not found`);
  return found;
}

/** Find a button whose visible text contains `text`. Throws if absent. */
export function buttonByText(host: HTMLElement, text: string, occurrence = 0): HTMLButtonElement {
  const matches = Array.from(host.querySelectorAll('button')).filter((b) =>
    (b.textContent || '').includes(text)
  );
  const found = matches[occurrence];
  if (!found) throw new Error(`button containing "${text}" (occurrence ${occurrence}) not found; buttons: ${matches.map((b) => JSON.stringify(b.textContent)).join(', ')}`);
  return found as HTMLButtonElement;
}

export function hasButton(host: HTMLElement, text: string): boolean {
  return Array.from(host.querySelectorAll('button')).some((b) => (b.textContent || '').includes(text));
}

export async function click(target: Element | null | undefined): Promise<void> {
  if (!target) throw new Error('click target is missing');
  await act(async () => {
    (target as HTMLElement).click();
  });
  await act(async () => {});
}

export async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

export async function selectValue(select: HTMLSelectElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

export async function typeIntoTextarea(input: HTMLTextAreaElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Dispatch a change event on a checkbox input (React onChange). */
export async function toggleCheckbox(input: HTMLInputElement): Promise<void> {
  await act(async () => {
    input.click();
  });
  await act(async () => {});
}
