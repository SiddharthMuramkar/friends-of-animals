/**
 * A video's length as this browser can read it, in milliseconds, or null
 * when it can't (Chrome and Firefox can't decode HEVC, a phone's usual
 * codec): the server and worker-media decide then.
 */
export function readVideoLength(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const objectUrl = URL.createObjectURL(file);
    const done = (length: number | null) => {
      video.removeAttribute("src");
      URL.revokeObjectURL(objectUrl);
      resolve(length);
    };
    video.preload = "metadata";
    video.muted = true;
    video.onloadedmetadata = () =>
      done(
        Number.isFinite(video.duration)
          ? Math.round(video.duration * 1000)
          : null
      );
    video.onerror = () => done(null);
    video.src = objectUrl;
  });
}
