import { afterEach, describe, expect, it, vi } from 'vitest';
import { triggerConfetti } from './confetti';

function makeCtx() {
  return {
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    globalAlpha: 1,
    fillStyle: '',
  };
}

function makeCanvas(ctx: ReturnType<typeof makeCtx> | null) {
  return {
    id: '',
    style: {} as Record<string, string>,
    width: 0,
    height: 0,
    getContext: vi.fn(() => ctx),
  };
}

describe('triggerConfetti', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('creates a canvas, spawns particles, and animates one frame', () => {
    const ctx = makeCtx();
    const canvas = makeCanvas(ctx);
    const bodyAppend = vi.fn();
    vi.stubGlobal('document', {
      getElementById: vi.fn(() => null),
      createElement: vi.fn(() => canvas),
      body: { appendChild: bodyAppend },
    });
    vi.stubGlobal('window', { innerWidth: 800, innerHeight: 600 });
    const raf = vi.fn(() => 0);
    vi.stubGlobal('requestAnimationFrame', raf);

    triggerConfetti(400, 200, 5);

    expect(canvas.id).toBe('familyos-confetti-canvas');
    expect(canvas.style.position).toBe('fixed');
    expect(canvas.style.zIndex).toBe('9999');
    expect(canvas.width).toBe(800);
    expect(canvas.height).toBe(600);
    expect(bodyAppend).toHaveBeenCalledWith(canvas);
    expect(ctx.clearRect).toHaveBeenCalled();
    // One animation frame was scheduled for the live particles.
    expect(raf).toHaveBeenCalledTimes(1);
  });

  it('reuses an existing canvas instead of creating a new one', () => {
    const ctx = makeCtx();
    const canvas = makeCanvas(ctx);
    const createElement = vi.fn(() => makeCanvas(ctx));
    vi.stubGlobal('document', {
      getElementById: vi.fn(() => canvas),
      createElement,
      body: { appendChild: vi.fn() },
    });
    vi.stubGlobal('window', { innerWidth: 800, innerHeight: 600 });
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 0));

    triggerConfetti();

    expect(createElement).not.toHaveBeenCalled();
    expect(canvas.width).toBe(800);
  });

  it('does nothing when the canvas has no 2d context', () => {
    const canvas = makeCanvas(null);
    vi.stubGlobal('document', {
      getElementById: vi.fn(() => null),
      createElement: vi.fn(() => canvas),
      body: { appendChild: vi.fn() },
    });
    vi.stubGlobal('window', { innerWidth: 800, innerHeight: 600 });
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 0));

    expect(() => triggerConfetti()).not.toThrow();
  });
});
