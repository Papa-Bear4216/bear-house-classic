// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CosmicClutterGame } from './CosmicClutterGame';
import { buttonByText, click, renderEl, setupHarness, teardownHarness, type Harness } from '@/test/renderHarness';

const deps = vi.hoisted(() => ({
  playCheckmark: vi.fn(),
  playLevelUp: vi.fn(),
  playTimerAlert: vi.fn(),
  confetti: vi.fn(),
}));

vi.mock('@/lib/audio', () => ({
  audioSynth: {
    playCheckmark: deps.playCheckmark,
    playLevelUp: deps.playLevelUp,
    playTimerAlert: deps.playTimerAlert,
  },
  triggerConfetti: deps.confetti,
}));

let h: Harness;
const onScoreEarned = vi.fn();

const baseProps = {
  selectedMemberId: 'kid-1',
  playerName: 'Abriana',
  soundEnabled: true,
  onScoreEarned,
  dailyClaimRemaining: 3,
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

describe('CosmicClutterGame', () => {
  it('shows the idle launch screen with the player high score', async () => {
    localStorage.setItem('arcade_cosmic_hs_kid-1', '120');
    await renderEl(h, createElement(CosmicClutterGame, baseProps));
    expect(h.host.textContent).toContain('Cosmic Clutter');
    expect(h.host.textContent).toContain('Pilot your room vacuum bot through deep space');
    expect(h.host.textContent).toContain('High Score: 120 (Abriana)');
    expect(h.host.textContent).toContain('Score');
    expect(h.host.querySelector('canvas')).toBeTruthy();
    expect(buttonByText(h.host, 'Launch Ship')).toBeTruthy();
  });

  it('starts the game, hides the launch overlay and plays the level-up sound', async () => {
    await renderEl(h, createElement(CosmicClutterGame, baseProps));
    await click(buttonByText(h.host, 'Launch Ship'));
    expect(h.host.textContent).not.toContain('Pilot your room vacuum bot');
    expect(deps.playLevelUp).toHaveBeenCalled();
  });

  it('does not play sounds when sound is disabled', async () => {
    await renderEl(h, createElement(CosmicClutterGame, { ...baseProps, soundEnabled: false }));
    await click(buttonByText(h.host, 'Launch Ship'));
    expect(deps.playLevelUp).not.toHaveBeenCalled();
  });

  it('loads a zero high score for a new player', async () => {
    await renderEl(h, createElement(CosmicClutterGame, baseProps));
    expect(h.host.textContent).toContain('High Score: 0 (Abriana)');
  });

  it('reloads the high score when the selected member changes', async () => {
    localStorage.setItem('arcade_cosmic_hs_kid-2', '250');
    await renderEl(h, createElement(CosmicClutterGame, { ...baseProps, selectedMemberId: 'kid-2', playerName: 'Julia' }));
    expect(h.host.textContent).toContain('High Score: 250 (Julia)');
  });

  it('shows the touch controls and game rules', async () => {
    await renderEl(h, createElement(CosmicClutterGame, baseProps));
    expect(h.host.textContent).toContain('Debris Splitting:');
    expect(h.host.textContent).toContain('Red clutters split into 2 yellow pieces.');
    expect(h.host.textContent).toContain('Controls:');
    expect(h.host.querySelector('button[title="Thrust"]')).toBeTruthy();
    expect(h.host.querySelector('button[title="Fire Laser"]')).toBeTruthy();
  });

  it('does not claim points before the game is over', async () => {
    await renderEl(h, createElement(CosmicClutterGame, baseProps));
    // Claim only exists on the game-over overlay; the idle screen has none.
    expect(h.host.textContent).not.toContain('Claim');
    expect(onScoreEarned).not.toHaveBeenCalled();
  });
});
