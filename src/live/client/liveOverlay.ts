import { getRgbStringForColor } from "../../utils/color/getRgbStringForColor";
import { QR_ENCODER } from "../../utils/objects/qr/qrEncoder";
import { PointerChannel } from "../protocol/channels";
import { JoinScreenOptions } from "./LiveOptions";

/** What a live talk draws over the slides: reactions, the remote's pointer, and the join code. */
export interface LiveOverlay {
  showReaction(emoji: string): void;
  showPointer(pointer: PointerChannel): void;
  readonly isJoinCodeShown: boolean;
  /** Shows the audience page's QR code over the slides, in place of one for another address. */
  showJoinCode(url: string, options?: JoinScreenOptions): void;
  hideJoinCode(): void;
  destroy(): void;
}

const MAX_FLOATING_REACTIONS = 40;
const POINTER_TIMEOUT = 4000;
const STYLE_ID = "presenter-live-overlay-style";

const STYLE = `
.presenter-live-overlay { position: absolute; inset: 0; pointer-events: none; overflow: hidden; z-index: 2; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
.presenter-live-reaction { position: absolute; bottom: 0; font-size: 6cqh; line-height: 1; animation: presenter-live-float 3.2s cubic-bezier(0.2, 0.6, 0.3, 1) forwards; will-change: transform, opacity; }
@keyframes presenter-live-float {
  0% { transform: translate(0, 0) scale(0.6); opacity: 0; }
  10% { transform: translate(0, -6cqh) scale(1.1); opacity: 1; }
  70% { opacity: 1; }
  100% { transform: translate(var(--drift), -60cqh) scale(1); opacity: 0; }
}
.presenter-live-pointer { position: absolute; width: 2.4cqh; height: 2.4cqh; margin: -1.2cqh 0 0 -1.2cqh; border-radius: 50%; background: rgba(239, 68, 68, 0.95); box-shadow: 0 0 0 0.5cqh rgba(239, 68, 68, 0.3), 0 0 2cqh rgba(239, 68, 68, 0.6); transition: opacity 0.2s; }
.presenter-live-join { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: 6cqw; background: #ffffff; color: #111827; pointer-events: auto; animation: presenter-live-fade 0.25s ease-out; }
.presenter-live-join canvas { width: 60cqh; height: 60cqh; border-radius: 1.5cqh; image-rendering: pixelated; }
.presenter-live-join-text { max-width: 40cqw; display: flex; flex-direction: column; gap: 3cqh; }
.presenter-live-join-title { font-size: 7.5cqh; font-weight: 700; line-height: 1.1; }
.presenter-live-join-url { font-size: 4.5cqh; color: #374151; overflow-wrap: anywhere; }
@keyframes presenter-live-fade { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .presenter-live-reaction { animation: presenter-live-fade-out 2.5s forwards; bottom: 8cqh; }
  @keyframes presenter-live-fade-out { 0% { opacity: 0; } 15% { opacity: 1; } 100% { opacity: 0; } }
  .presenter-live-join { animation: none; }
}
`;

/** Adds a layer over a presentation's slides for live features. */
export function createLiveOverlay(container: HTMLElement): LiveOverlay {
  const doc = container.ownerDocument;
  if (doc.getElementById(STYLE_ID) === null) {
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = STYLE;
    doc.head.appendChild(style);
  }
  const element = doc.createElement("div");
  element.className = "presenter-live-overlay";
  // Sizes in the overlay are relative to the slide, through container query units
  element.style.containerType = "size";
  element.setAttribute("aria-hidden", "true");
  container.appendChild(element);

  let pointer: HTMLDivElement | null = null;
  let pointerTimer: ReturnType<typeof setTimeout> | null = null;
  let joinCode: HTMLDivElement | null = null;
  let joinUrl: string | null = null;

  const hidePointer = () => {
    pointer?.remove();
    pointer = null;
  };

  const hideJoinCode = () => {
    joinCode?.remove();
    joinCode = null;
    joinUrl = null;
  };

  return {
    get isJoinCodeShown() {
      return joinCode !== null;
    },

    showReaction(emoji) {
      if (element.childElementCount > MAX_FLOATING_REACTIONS) {
        return;
      }
      const reaction = doc.createElement("span");
      reaction.className = "presenter-live-reaction";
      reaction.textContent = emoji;
      // Reactions rise from the bottom right, away from most slides' content
      reaction.style.right = `${3 + Math.random() * 12}%`;
      reaction.style.setProperty("--drift", `${(Math.random() - 0.5) * 8}cqw`);
      reaction.addEventListener("animationend", () => reaction.remove());
      element.appendChild(reaction);
    },

    showPointer(position) {
      if (pointerTimer !== null) {
        clearTimeout(pointerTimer);
        pointerTimer = null;
      }
      if (position === null) {
        hidePointer();
        return;
      }
      if (pointer === null) {
        pointer = doc.createElement("div");
        pointer.className = "presenter-live-pointer";
        element.appendChild(pointer);
      }
      pointer.style.left = `${position.x * 100}%`;
      pointer.style.top = `${position.y * 100}%`;
      // A remote that stops sending, like one that lost its connection, shouldn't leave it showing
      pointerTimer = setTimeout(hidePointer, POINTER_TIMEOUT);
    },

    showJoinCode(url, options = {}) {
      if (url === joinUrl) {
        return;
      }
      hideJoinCode();
      joinUrl = url;
      joinCode = doc.createElement("div");
      joinCode.className = "presenter-live-join";
      if (options.backgroundColor) {
        joinCode.style.background = getRgbStringForColor(options.backgroundColor);
      }
      if (options.fontFamily) {
        joinCode.style.fontFamily = options.fontFamily;
      }

      const canvas = doc.createElement("canvas");
      void drawQRCode(canvas, url);

      const text = doc.createElement("div");
      text.className = "presenter-live-join-text";
      const heading = doc.createElement("div");
      heading.className = "presenter-live-join-title";
      heading.textContent = options.title ?? "Join audience";
      if (options.titleColor) {
        heading.style.color = getRgbStringForColor(options.titleColor);
      }
      const link = doc.createElement("div");
      link.className = "presenter-live-join-url";
      link.textContent = url.replace(/^https?:\/\//, "");
      if (options.urlColor) {
        link.style.color = getRgbStringForColor(options.urlColor);
      }
      text.append(heading, link);

      joinCode.append(canvas, text);
      element.appendChild(joinCode);
    },

    hideJoinCode,

    destroy() {
      if (pointerTimer !== null) {
        clearTimeout(pointerTimer);
      }
      element.remove();
    },
  };
}

/** Draws a QR code onto a canvas, once the encoder has loaded. */
export async function drawQRCode(canvas: HTMLCanvasElement, text: string): Promise<void> {
  await QR_ENCODER.load();
  const encoded = QR_ENCODER.encode(text, "M");
  if (encoded.status !== "ready") {
    return;
  }
  const { modules } = encoded;
  const margin = 2;
  const cells = modules.length + margin * 2;
  const scale = Math.max(4, Math.ceil(640 / cells));
  canvas.width = cells * scale;
  canvas.height = cells * scale;
  const context = canvas.getContext("2d");
  if (context === null) {
    return;
  }
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#000000";
  modules.forEach((row, y) =>
    row.forEach((isDark, x) => {
      if (isDark) {
        context.fillRect((x + margin) * scale, (y + margin) * scale, scale, scale);
      }
    }),
  );
}
