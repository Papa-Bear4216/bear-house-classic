import { describe, expect, it, vi } from 'vitest';
import { createCameraPreview } from './cameraPreview';

function fakeStream() {
  const stop = vi.fn();
  return { stop, stream: { getTracks: () => [{ stop }] } };
}

describe('camera preview lifecycle', () => {
  it('stops a stream that arrives after the scanner is closed', async () => {
    const camera = createCameraPreview();
    const { stream, stop } = fakeStream();
    let grantPermission!: (stream: object) => void;
    const getUserMedia = vi.fn().mockImplementation(() => new Promise((resolve) => { grantPermission = resolve; }));
    const getVideo = vi.fn();

    const starting = camera.start({ getUserMedia }, getVideo);
    camera.stop();
    grantPermission(stream);

    await expect(starting).resolves.toBe(false);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(getVideo).not.toHaveBeenCalled();
  });

  it('keeps the granted stream if the browser blocks playback', async () => {
    const camera = createCameraPreview();
    const { stream, stop } = fakeStream();
    const playbackError = new DOMException('Playback requires interaction', 'NotAllowedError');
    const video = { srcObject: null, play: vi.fn().mockRejectedValue(playbackError) };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      await expect(camera.start({ getUserMedia: vi.fn().mockResolvedValue(stream) }, () => video)).resolves.toBe(true);
      expect(video.srcObject).toBe(stream);
      expect(stop).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
      camera.stop();
    }
  });

  it('reports a denied permission without touching the video', async () => {
    const camera = createCameraPreview();
    const denied = new DOMException('Camera permission denied', 'NotAllowedError');
    const getVideo = vi.fn();

    await expect(camera.start({ getUserMedia: vi.fn().mockRejectedValue(denied) }, getVideo)).rejects.toBe(denied);
    expect(getVideo).not.toHaveBeenCalled();
  });

  it('releases the first stream when a newer preview starts', async () => {
    const camera = createCameraPreview();
    const first = fakeStream();
    const second = fakeStream();
    const getUserMedia = vi.fn().mockResolvedValueOnce(first.stream).mockResolvedValueOnce(second.stream);
    const video = { srcObject: null, play: vi.fn().mockResolvedValue(undefined) };

    await expect(camera.start({ getUserMedia }, () => video)).resolves.toBe(true);
    await expect(camera.start({ getUserMedia }, () => video)).resolves.toBe(true);
    expect(first.stop).toHaveBeenCalledTimes(1);
    expect(video.srcObject).toBe(second.stream);
    expect(second.stop).not.toHaveBeenCalled();
  });
});
