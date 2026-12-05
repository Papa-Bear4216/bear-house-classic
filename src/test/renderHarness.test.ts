// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  el,
  renderEl,
  rerenderEl,
  setupHarness,
  teardownHarness,
  typeIntoTextarea,
  type Harness,
} from './renderHarness';

describe('renderHarness helpers', () => {
  let h: Harness;

  beforeEach(() => {
    h = setupHarness();
  });

  afterEach(async () => {
    await teardownHarness(h);
  });

  it('el() renders raw HTML and rerenderEl() replaces it', async () => {
    await renderEl(h, el('<span>first</span>'));
    expect(h.host.textContent).toContain('first');
    await rerenderEl(h, el('<span>second</span>'));
    expect(h.host.textContent).toContain('second');
    expect(h.host.textContent).not.toContain('first');
  });

  it('typeIntoTextarea() sets the value via the native setter + input event', async () => {
    await renderEl(h, createElement('textarea', { 'data-testid': 'notes' }));
    const ta = h.host.querySelector('textarea') as HTMLTextAreaElement;
    expect(ta).not.toBeNull();
    await typeIntoTextarea(ta, 'hello notes');
    expect(ta.value).toBe('hello notes');
  });
});
