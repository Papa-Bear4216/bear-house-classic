import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import CalmReply from './CalmReply';

describe('Public CalmReply page', () => {
  it('renders plain-language copy, privacy notice, short BIFF explainer, and soft signup CTA', () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(CalmReply)),
    );

    expect(html).toContain('Calm Reply');
    expect(html).toContain('teacher, landlord, coworker, or ex');
    expect(html).toContain('Brief, Informative, Friendly, Firm');
    expect(html).toContain('nothing you paste is stored or logged');
    expect(html).toContain('Try HotMessExpress Free (7-day trial)');
  });
});
