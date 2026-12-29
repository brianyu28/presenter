import { LoadingStatus } from "../../../types/ObjectLoader";
import { createListeners } from "../../core/createListeners";

/** How much of a QR code can be damaged and still scan: about 7%, 15%, 25% or 30%. */
export const QRErrorCorrection = {
  LOW: "L",
  MEDIUM: "M",
  QUARTILE: "Q",
  HIGH: "H",
} as const;

export type QRErrorCorrection = (typeof QRErrorCorrection)[keyof typeof QRErrorCorrection];

/** A QR code's modules, row by row, where `true` is dark. */
export type QRModules = readonly (readonly boolean[])[];

type Encode = (typeof import("uqr"))["encode"];

const listeners = createListeners();
let encode: Encode | null = null;
let loading: Promise<void> | null = null;
let loadError: Error | null = null;
const cache = new Map<string, QRModules>();

/**
 * Turns text into QR codes. The encoder is only imported once a QR code is drawn, so decks without
 * them never load it.
 */
export const QR_ENCODER = {
  subscribe: listeners.subscribe,

  load(): Promise<void> {
    loading ??= import("uqr").then(
      (module) => {
        encode = module.encode;
        listeners.notify();
      },
      (error: unknown) => {
        loadError = error instanceof Error ? error : new Error(String(error));
        listeners.notify();
      },
    );
    return loading;
  },

  /** Returns a QR code's modules, or that the encoder is still loading. */
  encode(text: string, errorCorrection: QRErrorCorrection): LoadingStatus<{ modules: QRModules }> {
    if (loadError !== null) {
      return { status: "failed", error: loadError };
    }
    if (encode === null) {
      void QR_ENCODER.load();
      return { status: "loading" };
    }
    const key = `${errorCorrection}:${text}`;
    let modules = cache.get(key);
    if (modules === undefined) {
      modules = encode(text, { ecc: errorCorrection, border: 0 }).data;
      cache.set(key, modules);
    }
    return { status: "ready", modules };
  },
};
