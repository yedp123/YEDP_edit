export async function seekVideoExact(video: HTMLVideoElement, targetSec: number): Promise<void> {
  if (video.readyState < 2) {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        resolve();
      }, 3000);
      const cleanup = (): void => {
        clearTimeout(timer);
        video.removeEventListener('loadeddata', onLoaded);
        video.removeEventListener('canplay', onLoaded);
        video.removeEventListener('error', onErr);
      };
      const onLoaded = (): void => {
        cleanup();
        resolve();
      };
      const onErr = (): void => {
        cleanup();
        reject(new Error('Failed to load video frame data for export.'));
      };
      video.addEventListener('loadeddata', onLoaded);
      video.addEventListener('canplay', onLoaded);
      video.addEventListener('error', onErr);
    });
  }

  const maxSec =
    Number.isFinite(video.duration) && video.duration > 0
      ? Math.max(0, video.duration - 0.025)
      : Math.max(0, targetSec);
  const safe = Math.max(0, Math.min(targetSec, maxSec));
  if (Math.abs(video.currentTime - safe) <= 0.004 && video.readyState >= 2) return;

  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, 2000);
    const cleanup = (): void => {
      clearTimeout(timer);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onSeeked);
    };
    const onSeeked = (): void => {
      cleanup();
      resolve();
    };
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onSeeked);
    video.currentTime = safe;
  });

  if (video.readyState < 2) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        video.removeEventListener('canplay', onReady);
        video.removeEventListener('loadeddata', onReady);
        resolve();
      }, 500);
      const onReady = (): void => {
        clearTimeout(timer);
        video.removeEventListener('canplay', onReady);
        video.removeEventListener('loadeddata', onReady);
        resolve();
      };
      video.addEventListener('canplay', onReady);
      video.addEventListener('loadeddata', onReady);
    });
  }
}
