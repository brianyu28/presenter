import { LiveProps } from "../live/values/LiveValue";
import { Alignment } from "../types/Alignment";
import { assertNever } from "../utils/core/assertNever";
import { WebView } from "./WebView";

export interface ScreenCaptureProps extends LiveProps<Omit<WebView, "mount" | "url" | "zoom">> {
  readonly alignment?: Alignment;
  /** How much to enlarge the video from its own size, which leaves the box the same size. */
  readonly zoom?: number;
}

/** A live video of a window or screen, which the browser asks for when the slide opens. */
export function ScreenCapture({
  alignment = Alignment.LEFT,
  zoom = 1,
  ...props
}: ScreenCaptureProps = {}): WebView {
  function mount(root: HTMLElement) {
    // Create video element
    const video = document.createElement("video");
    video.autoplay = true;
    video.style.transform = `scale(${zoom})`;

    switch (alignment) {
      case Alignment.LEFT:
        video.style.transformOrigin = "top left";
        break;
      case Alignment.CENTER:
        video.style.transformOrigin = "top center";
        break;
      case Alignment.RIGHT:
        video.style.transformOrigin = "top right";
        break;
      default:
        assertNever(alignment);
    }
    root.appendChild(video);

    let mediaStream: MediaStream | null = null;
    let isCleanedUp = false;

    // Start screen sharing session
    const displayMediaOptions = {
      video: {
        displaySurface: "window",
      },
      audio: false,
    };

    navigator.mediaDevices
      .getDisplayMedia(displayMediaOptions)
      .then((stream) => {
        // The slide may have changed while the user was choosing what to share
        if (isCleanedUp) {
          stopStream(stream);
          return;
        }

        mediaStream = stream;
        const videoTrack = stream.getVideoTracks()[0];

        // If user ends screen sharing, hide the video.
        if (videoTrack !== undefined) {
          videoTrack.onended = function () {
            video.style.display = "none";
          };
        }

        video.srcObject = stream;
        // Leaving the slide before it starts interrupts it, which isn't a problem
        video.play().catch(() => undefined);
      })
      .catch((error) => {
        console.error("Could not start screen capture -", error);
      });

    // Stop screen sharing on cleanup
    return () => {
      isCleanedUp = true;
      if (mediaStream !== null) {
        stopStream(mediaStream);
      }
      video.style.display = "none";
      video.srcObject = null;
    };
  }

  return WebView({ ...props, mount });
}

function stopStream(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop());
}
