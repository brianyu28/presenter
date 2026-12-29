/** Returns a copy of the frame that a video is at, which is at most `maxWidth` pixels wide. */
export function copyVideoFrame(
  video: HTMLVideoElement,
  maxWidth: number = Infinity,
): HTMLCanvasElement {
  const { videoHeight, videoWidth } = video;
  const scale = Math.min(1, maxWidth / videoWidth);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(videoWidth * scale);
  canvas.height = Math.round(videoHeight * scale);
  canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
}
