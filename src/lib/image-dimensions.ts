/**
 * An image's pixel dimensions as this browser can read them, or null
 * when it can't (for example HEIC/HEIF in Chrome or Firefox): worker-media
 * enforces the minimum resolution authoritatively on the server.
 */
export function readImageDimensions(
  file: File
): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);
    const done = (size: { width: number; height: number } | null) => {
      image.removeAttribute("src");
      URL.revokeObjectURL(objectUrl);
      resolve(size);
    };
    image.onload = () =>
      done(
        image.naturalWidth > 0 && image.naturalHeight > 0
          ? { width: image.naturalWidth, height: image.naturalHeight }
          : null
      );
    image.onerror = () => done(null);
    image.src = objectUrl;
  });
}
