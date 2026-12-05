import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audioSynth, triggerConfetti } from './audio';

function makeParam() {
  return {
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
  };
}

function makeAudioContext(state = 'running') {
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
    state,
    destination: {},
    resume: vi.fn().mockResolvedValue(undefined),
    createOscillator: vi.fn(osc),
    createGain: vi.fn(gain),
  };
}

describe('audio triggerConfetti', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('does nothing when there is no document', () => {
    expect(() => triggerConfetti()).not.toThrow();
  });

  it('creates a container with 75 particles and removes it after 4s', () => {
    vi.useFakeTimers();
    const elements: any[] = [];
    const makeElement = () => {
      const el: any = { style: {}, appendChild: vi.fn(), remove: vi.fn() };
      elements.push(el);
      return el;
    };
    const bodyAppend = vi.fn();
    vi.stubGlobal('document', {
      createElement: vi.fn(makeElement),
      body: { appendChild: bodyAppend },
    });
    vi.stubGlobal('window', { innerWidth: 800, innerHeight: 600 });
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 0));

    triggerConfetti();

    // 1 container + 75 particles.
    expect(elements).toHaveLength(76);
    expect(bodyAppend).toHaveBeenCalledTimes(1);
    expect(bodyAppend.mock.calls[0][0]).toBe(elements[0]);
    expect(elements[0].remove).not.toHaveBeenCalled();

    vi.advanceTimersByTime(4000);
    expect(elements[0].remove).toHaveBeenCalledTimes(1);
  });
});

describe('audioSynth', () => {
  // audioSynth is a module singleton that caches its AudioContext after the
  // first use, so all tests in this file share one fake context.
  const ctx = makeAudioContext();

  beforeEach(() => {
    ctx.state = 'running';
    ctx.createOscillator.mockClear();
    ctx.createGain.mockClear();
    ctx.resume.mockClear();
    const AudioCtx = function () { return ctx; };
    vi.stubGlobal('window', { AudioContext: AudioCtx });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('plays the checkmark, level-up, and timer chimes through the fake context', () => {
    audioSynth.playCheckmark();
    expect(ctx.createOscillator).toHaveBeenCalledTimes(3);
    audioSynth.playLevelUp();
    expect(ctx.createOscillator).toHaveBeenCalledTimes(7);
    audioSynth.playTimerAlert();
    expect(ctx.createOscillator).toHaveBeenCalledTimes(9);
  });

  it('resumes a suspended context before playing', () => {
    ctx.state = 'suspended';
    audioSynth.playCheckmark();
    expect(ctx.resume).toHaveBeenCalled();
  });
});
