import { describe, expect, it } from 'vitest';
import { composeHermesReply } from './hermesTruth';

describe('verified Hermes replies', () => {
  it('keeps the real answer and replaces a false success claim with the write result', () => {
    const text = composeHermesReply(
      'You are running on Gemini Flash. I saved all 7 tasks.',
      [{ ok: false, result: 'Task "dishes" did not save' }],
      ['Pack lunch'],
    );
    expect(text).toContain('Gemini Flash');
    expect(text).not.toMatch(/saved all 7/i);
    expect(text).toContain('Not saved: Task "dishes" did not save');
    expect(text).toContain('Nothing was saved.');
  });

  it('drops chores that are not in the household data', () => {
    const text = composeHermesReply(
      'You still need to "Do the dishes" and "Wipe the counters".',
      [],
      ['Pack lunch', 'TEST Soccer'],
    );
    expect(text).not.toContain('Do the dishes');
    expect(text).not.toContain('Wipe the counters');
  });

  it('reports a batch exactly, including skipped duplicates', () => {
    const text = composeHermesReply('I saved everything.', [{
      ok: true,
      kind: 'report',
      result: 'Saved 1: task "Pack lunch". Skipped 1 already listed: task "TEST Soccer".',
    }]);
    expect(text).toContain('Saved 1: task "Pack lunch"');
    expect(text).toContain('TEST Soccer');
    expect(text).not.toMatch(/everything is in/i);
  });
});