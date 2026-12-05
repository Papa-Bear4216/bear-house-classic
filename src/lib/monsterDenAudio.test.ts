import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./random', () => ({ randomUnit: () => 0.9 }));

import { monsterAudio } from './monsterDenAudio';

function makeParam() {
  return {
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
  };
}

function makeAudioContext() {
  const osc = () => ({
    type: '',
    frequency: makeParam(),
    connect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  });
  const gain = () => ({ gain: makeParam(), connect: vi.fn() });
  return {
    currentTime: 0,
    state: 'running',
    sampleRate: 44100,
    destination: {},
    resume: vi.fn().mockResolvedValue(undefined),
    createOscillator: vi.fn(osc),
    createGain: vi.fn(gain),
    createBuffer: vi.fn((_channels: number, length: number) => ({
      getChannelData: () => new Float32Array(length),
    })),
    createBufferSource: vi.fn(() => ({
      buffer: null as unknown,
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    })),
    createBiquadFilter: vi.fn(() => ({
      type: '',
      frequency: makeParam(),
      Q: makeParam(),
      connect: vi.fn(),
    })),
  };
}

describe('monsterAudio', () => {
  // monsterAudio is a module singleton that caches its AudioContext after
  // the first use, so all tests in this file share one fake context.
  const ctx = makeAudioContext();
  const savedWindow = (globalThis as any).window;

  beforeEach(() => {
    ctx.state = 'running';
    ctx.createOscillator.mockClear();
    ctx.createGain.mockClear();
    ctx.resume.mockClear();
    ctx.createBuffer.mockClear();
    ctx.createBufferSource.mockClear();
    ctx.createBiquadFilter.mockClear();
    const AudioCtx = function () { return ctx; };
    vi.stubGlobal('window', {
      AudioContext: AudioCtx,
      innerWidth: 800,
      innerHeight: 600,
      setInterval: (...args: [() => void, number]) => globalThis.setInterval(...args),
      clearInterval: (id: unknown) => globalThis.clearInterval(id as never),
      setTimeout: (...args: [() => void, number]) => globalThis.setTimeout(...args),
      clearTimeout: (id: unknown) => globalThis.clearTimeout(id as never),
    });
    monsterAudio.setMuted(false);
  });

  afterEach(() => {
    monsterAudio.stopMusic();
    monsterAudio.stopLullaby();
    monsterAudio.setMuted(false);
    if (savedWindow === undefined) delete (globalThis as any).window;
    else vi.stubGlobal('window', savedWindow);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('does nothing when there is no window to create a context from', () => {
    delete (globalThis as any).window;
    const before = ctx.createOscillator.mock.calls.length;
    monsterAudio.playSound('tick');
    expect(ctx.createOscillator.mock.calls.length).toBe(before);
  });

  it('plays every sound effect without throwing', () => {
    const keys = ['tick', 'coin', 'squeak', 'fart', 'burp', 'laser', 'airhorn', 'cheer', 'fanfare', 'lullaby_chime'] as const;
    for (const key of keys) {
      expect(() => monsterAudio.playSound(key)).not.toThrow();
    }
    expect(ctx.createOscillator).toHaveBeenCalled();
    // The cheer effect builds a noise buffer instead of oscillators.
    expect(ctx.createBuffer).toHaveBeenCalled();
    expect(ctx.createBiquadFilter).toHaveBeenCalled();
  });

  it('stays silent while muted and resumes after unmuting', () => {
    monsterAudio.setMuted(true);
    expect(monsterAudio.getIsMuted()).toBe(true);
    monsterAudio.playSound('tick');
    expect(ctx.createOscillator).not.toHaveBeenCalled();
    monsterAudio.setMuted(false);
    monsterAudio.playSound('tick');
    expect(ctx.createOscillator).toHaveBeenCalled();
  });

  it('toggles the chiptune loop on and off', () => {
    vi.useFakeTimers();
    expect(monsterAudio.toggleMusic()).toBe(true);
    expect(monsterAudio.getIsMusicPlaying()).toBe(true);
    const callsAfterStart = ctx.createOscillator.mock.calls.length;
    vi.advanceTimersByTime(220 * 5);
    // Each step plays a melody note (randomUnit is mocked to 0.9) plus a
    // bass note every fourth step.
    expect(ctx.createOscillator.mock.calls.length).toBeGreaterThan(callsAfterStart);

    expect(monsterAudio.toggleMusic()).toBe(false);
    expect(monsterAudio.getIsMusicPlaying()).toBe(false);
    const callsAfterStop = ctx.createOscillator.mock.calls.length;
    vi.advanceTimersByTime(220 * 5);
    expect(ctx.createOscillator.mock.calls.length).toBe(callsAfterStop);
  });

  it('does not start music while muted', () => {
    monsterAudio.setMuted(true);
    monsterAudio.startMusic();
    expect(monsterAudio.getIsMusicPlaying()).toBe(false);
  });

  it('toggles the lullaby and plays its notes on an interval', () => {
    vi.useFakeTimers();
    expect(monsterAudio.toggleLullaby()).toBe(true);
    expect(monsterAudio.getIsLullabyPlaying()).toBe(true);
    // The first note plays immediately on start.
    expect(ctx.createOscillator).toHaveBeenCalled();
    const callsAfterStart = ctx.createOscillator.mock.calls.length;
    vi.advanceTimersByTime(750 * 3);
    expect(ctx.createOscillator.mock.calls.length).toBeGreaterThan(callsAfterStart);

    expect(monsterAudio.toggleLullaby()).toBe(false);
    expect(monsterAudio.getIsLullabyPlaying()).toBe(false);
  });

  it('stops the lullaby when muted', () => {
    monsterAudio.startLullaby();
    expect(monsterAudio.getIsLullabyPlaying()).toBe(true);
    monsterAudio.setMuted(true);
    expect(monsterAudio.getIsLullabyPlaying()).toBe(false);
  });
});
