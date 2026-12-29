import { ComputedObject, defineObject } from "../computed/defineObject";
import { Anchor, DEFAULT_ANCHOR } from "../types/Anchor";
import { Color } from "../types/Color";
import { Position } from "../types/Position";
import { Size } from "../types/Size";
import { SlideObject } from "../types/SlideObject";
import { getBoundingBox } from "../utils/layout/getBoundingBox";
import { QR_ENCODER, QRErrorCorrection } from "../utils/objects/qr/qrEncoder";
import { Rectangle } from "./Rectangle";

export interface QRCodeProps {
  /** What the code holds, usually a link. */
  readonly text: string;
  readonly x: number;
  readonly y: number;
  /** Width and height of the code, including its margin, in pixels. */
  readonly size: number;
  readonly anchor: Anchor;
  /** Color of the dark squares. */
  readonly color: Color;
  /** Color behind the code. Scanners need it to be lighter than `color`. */
  readonly backgroundColor: Color;
  /** How much of the code can be covered and still scan; higher levels make denser codes. */
  readonly errorCorrection: QRErrorCorrection;
  /** Space around the code, in squares. Scanners find codes more easily with 2 or more. */
  readonly margin: number;
  /** How round the background's corners are, in pixels. */
  readonly cornerRadius: number;
}

export type QRCode = ComputedObject<QRCodeProps>;

/**
 * A QR code, drawn as squares so that it stays sharp at any size and in PDF and PowerPoint
 * exports. For example, `QRCode({ text: "https://example.com", size: 600 })`.
 */
export const QRCode = /* @__PURE__ */ defineObject<QRCodeProps>({
  type: "QRCode",
  defaults: {
    text: "",
    x: 0,
    y: 0,
    size: 600,
    anchor: DEFAULT_ANCHOR,
    color: Color.BLACK,
    backgroundColor: Color.WHITE,
    errorCorrection: QRErrorCorrection.MEDIUM,
    margin: 2,
    cornerRadius: 0,
  },
  discrete: ["margin"],
  loader: QR_ENCODER,
  draw: (code) => {
    const { origin } = getBoundingBox(
      Position({ x: code.x, y: code.y }),
      code.anchor,
      Size({ width: code.size, height: code.size }),
    );
    const objects: SlideObject[] = [
      Rectangle({
        x: origin.x,
        y: origin.y,
        width: code.size,
        height: code.size,
        fillColor: code.backgroundColor,
        cornerRadius: code.cornerRadius,
      }),
    ];
    if (code.text === "") {
      return objects;
    }

    const encoded = QR_ENCODER.encode(code.text, code.errorCorrection);
    if (encoded.status !== "ready") {
      return objects;
    }

    const { modules } = encoded;
    const margin = Math.max(0, Math.round(code.margin));
    const moduleSize = code.size / (modules.length + margin * 2);
    // Overlap squares very slightly, so that no hairlines show between them
    const overlap = moduleSize * 0.02;

    // Each run of dark squares in a row is one rectangle
    modules.forEach((row, rowIndex) => {
      let start: number | null = null;
      for (let col = 0; col <= row.length; col++) {
        const isDark = row[col] === true;
        if (isDark && start === null) {
          start = col;
        } else if (!isDark && start !== null) {
          objects.push(
            Rectangle({
              x: origin.x + (margin + start) * moduleSize,
              y: origin.y + (margin + rowIndex) * moduleSize,
              width: (col - start) * moduleSize + overlap,
              height: moduleSize + overlap,
              fillColor: code.color,
            }),
          );
          start = null;
        }
      }
    });
    return objects;
  },
});
