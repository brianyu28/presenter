import { QRCode, QRCodeProps } from "../objects/QRCode";
import { SlideObject } from "../types/SlideObject";
import { LiveProps, LiveValue } from "./values/LiveValue";

/** The audience page's address while the presentation is live, or an empty string otherwise. */
export const liveAudienceUrl: LiveValue<string> = LiveValue((data) => data.audienceUrl ?? "");

/** How many audience members are connected. */
export const liveViewerCount: LiveValue<number> = LiveValue((data) => data.viewers);

/**
 * A QR code for the presentation's audience page, which the audience scans to join. It shows
 * nothing until the presentation connects to its relay, and changes if the relay's address does,
 * like when a tunnel starts.
 */
export function LiveQRCode(
  props: LiveProps<Omit<QRCodeProps, "text"> & Omit<SlideObject, "objectType">> | null = null,
): QRCode {
  return QRCode({ ...props, text: liveAudienceUrl });
}
