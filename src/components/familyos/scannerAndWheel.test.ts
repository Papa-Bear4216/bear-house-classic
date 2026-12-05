// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tryOnDeviceVision } from '@/lib/onDeviceVision';
import ChoreScanner from './ChoreScanner';
import MobileActionWheel from './MobileActionWheel';
import ReceiptScanner from './ReceiptScanner';

vi.mock('@/lib/onDeviceVision', () => ({ tryOnDeviceVision: vi.fn() }));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  vi.mocked(tryOnDeviceVision).mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  Reflect.deleteProperty(navigator, 'mediaDevices');
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function button(name: RegExp) {
  const item = Array.from(document.querySelectorAll('button')).find((candidate) =>
    name.test(candidate.getAttribute('aria-label') ?? candidate.textContent.trim()));
  if (!item) throw new Error(`Missing button ${name}`);
  return item;
}

async function click(name: RegExp) {
  await act(async () => button(name).click());
}

function grantCamera() {
  const stop = vi.fn();
  const stream = { getTracks: () => [{ stop }] };
  const getUserMedia = vi.fn().mockResolvedValue(stream);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(2);
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(640);
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(480);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({ drawImage: vi.fn() }) as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,fixture-frame');
  return { getUserMedia, stop };
}

describe('camera scanners', () => {
  it.each([
    { render: () => createElement(ChoreScanner, { onClose: vi.fn(), onSave: vi.fn() }), ready: 'Ready' },
    { render: () => createElement(ReceiptScanner, { onClose: vi.fn(), onSave: vi.fn() }), ready: 'Ready to scan' },
  ])('stops the active preview on unmount', async ({ render, ready }) => {
    const { getUserMedia, stop } = grantCamera();
    await act(async () => root.render(render()));
    expect(host.textContent).toContain(ready);
    expect(getUserMedia).toHaveBeenCalledOnce();
    await act(async () => root.render(null));
    expect(stop).toHaveBeenCalledOnce();
  });

  it('keeps the receipt scan usable when there is no camera', async () => {
    await act(async () => root.render(createElement(ReceiptScanner, { onClose: vi.fn(), onSave: vi.fn() })));
    expect(host.textContent).toContain('Camera not available on this browser');
    expect(button(/Upload Photo/).disabled).toBe(false);
    grantCamera();
    await click(/Retry Camera/);
    expect(host.textContent).toContain('Ready to scan');
  });

  it('explains a denied camera permission and lets a chore scanner retry', async () => {
    const { getUserMedia } = grantCamera();
    getUserMedia.mockRejectedValueOnce(new DOMException('Permission denied', 'NotAllowedError'));
    await act(async () => root.render(createElement(ChoreScanner, { onClose: vi.fn(), onSave: vi.fn() })));
    expect(host.textContent).toContain('Camera permission denied');
    await click(/Retry/i);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('Ready');
  });

  it('waits for an in-flight live chore scan and resumes after a failed attempt', async () => {
    grantCamera();
    vi.useFakeTimers();
    let rejectScan: (error: Error) => void;
    vi.mocked(tryOnDeviceVision)
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectScan = reject; }))
      .mockResolvedValueOnce({ ok: true, source: 'on-device', text: '[{"chore":"Wash dishes","detail":"Sink","priority":"high"}]' });
    await act(async () => root.render(createElement(ChoreScanner, { onClose: vi.fn(), onSave: vi.fn() })));
    await click(/🔴 Live/);
    await click(/Start Live Scan/);
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(tryOnDeviceVision).toHaveBeenCalledOnce();
    await act(async () => rejectScan(new Error('Vision temporarily unavailable')));
    expect(host.textContent).toContain('Scan failed. Try again.');
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(host.textContent).toContain('Wash dishes');
    await click(/^Stop$/);
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(tryOnDeviceVision).toHaveBeenCalledTimes(2);
  });

  it('starts a fresh camera stream after a receipt scan', async () => {
    const { getUserMedia, stop } = grantCamera();
    vi.mocked(tryOnDeviceVision).mockResolvedValueOnce({
      ok: true, source: 'on-device', text: '[{"name":"Oats","quantity":2,"unit":"bag","category":"Other"}]',
    });
    await act(async () => root.render(createElement(ReceiptScanner, { onClose: vi.fn(), onSave: vi.fn() })));
    await click(/Capture & Scan/);
    expect(host.textContent).toContain('Oats');
    await click(/Scan Another/);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(stop).toHaveBeenCalled();
    expect(host.textContent).toContain('Ready to scan');
  });
});

describe('mobile action wheel', () => {
  it('keeps tab focus on the selected option, wraps arrows, and activates it', async () => {
    const onNav = vi.fn();
    await act(async () => root.render(createElement(MobileActionWheel, {
      suggestion: { module: 'household', title: 'Chores', reason: 'Time to tidy' },
      isChild: false,
      onNav,
    })));
    await click(/Open your action wheel/);
    const chores = button(/Chores, suggested/);
    expect(document.activeElement).toBe(chores);
    const key = async (value: string) => act(async () => {
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }));
    });
    await key('ArrowLeft');
    const checkIn = button(/^Check-in$/);
    expect(document.activeElement).toBe(checkIn);
    expect(checkIn.tabIndex).toBe(0);
    expect(chores.tabIndex).toBe(-1);
    await key('ArrowRight');
    expect(document.activeElement).toBe(chores);
    await key('Enter');
    expect(onNav).toHaveBeenCalledWith('household');
  });

  it('lets a child choose an action with a click before navigating', async () => {
    const onNav = vi.fn();
    await act(async () => root.render(createElement(MobileActionWheel, {
      suggestion: { module: 'family', title: 'Family', reason: 'Time together' },
      isChild: true,
      onNav,
    })));
    await click(/Open your action wheel/);
    await click(/^Rewards$/);
    expect(onNav).not.toHaveBeenCalled();
    expect(button(/^Rewards$/).getAttribute('aria-pressed')).toBe('true');
    await click(/Go to Rewards/);
    expect(onNav).toHaveBeenCalledWith('rewards');
  });
});
