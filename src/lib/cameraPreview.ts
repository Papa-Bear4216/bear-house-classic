/** Owns the camera stream for one mounted scanner. */
export function createCameraPreview() {
  let generation = 0;
  let stream: MediaStream | null = null;

  function stop() {
    generation += 1;
    for (const track of stream?.getTracks() ?? []) track.stop();
    stream = null;
  }

  async function start(
    devices: Pick<MediaDevices, 'getUserMedia'>,
    getVideo: () => Pick<HTMLVideoElement, 'srcObject' | 'play'> | null,
  ) {
    stop();
    const request = generation;
    try {
      const nextStream = await devices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      if (request !== generation) {
        for (const track of nextStream.getTracks()) track.stop();
        return false;
      }

      stream = nextStream;
      const video = getVideo();
      if (video) {
        video.srcObject = stream;
        await video.play().catch(() => {
          if (request === generation) console.warn('Could not start camera preview playback.');
        });
      }
      return request === generation;
    } catch (error) {
      if (request !== generation) return false;
      stop();
      throw error;
    }
  }

  return { start, stop };
}
