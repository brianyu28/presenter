import { createListeners } from "../../utils/core/createListeners";
import { EquationLayout } from "../types/EquationLayout";
import { EquationTypesetter, EquationTypesetting } from "../types/EquationTypesetter";
import { FONT_FILES } from "./fontFiles";
import { getEquationLayout, SvgReader } from "./getEquationLayout";
import { loadMathJax, TEX_PACKAGES } from "./loadMathJax";

interface Converter {
  /** Typesets an equation, throwing an error with a `retry` promise if a font file is needed. */
  readonly convert: (latex: string, display: boolean) => EquationLayout;
  /** Typesets an equation, loading any font files that it needs. */
  readonly convertAfterLoading: (latex: string, display: boolean) => Promise<EquationLayout>;
}

let converter: Converter | null = null;
let converterPromise: Promise<Converter> | null = null;
let failure: Error | null = null;

const layoutByKey = new Map<string, EquationLayout>();
const loadingByKey = new Map<string, Promise<EquationLayout>>();
/** Equations that couldn't be typeset, like when a font file they need didn't load */
const failureByKey = new Map<string, Error>();
/** Equations that were drawn before they were ready, so they should be drawn again once they are */
const awaitedKeys = new Set<string>();
const { notify, subscribe } = createListeners();

/** Typesets equations with MathJax, which is loaded the first time it's needed. */
export const MATHJAX_TYPESETTER: EquationTypesetter = {
  typeset(latex: string, display: boolean): EquationTypesetting {
    const key = getKey(latex, display);
    const layout = layoutByKey.get(key);
    if (layout !== undefined) {
      return { status: "ready", layout };
    }
    if (failure !== null) {
      return { status: "failed", error: failure };
    }
    const keyFailure = failureByKey.get(key);
    if (keyFailure !== undefined) {
      return { status: "failed", error: keyFailure };
    }

    if (converter !== null && !loadingByKey.has(key)) {
      try {
        return { status: "ready", layout: store(key, converter.convert(latex, display)) };
      } catch (error) {
        if (!isRetry(error)) {
          throw error;
        }
      }
    }

    if (!awaitedKeys.has(key)) {
      awaitedKeys.add(key);
      const onLoad = () => {
        awaitedKeys.delete(key);
        notify();
      };
      MATHJAX_TYPESETTER.load(latex, display).then(onLoad, onLoad);
    }
    return { status: "loading" };
  },

  load(latex: string, display: boolean): Promise<EquationLayout> {
    const key = getKey(latex, display);
    const layout = layoutByKey.get(key);
    if (layout !== undefined) {
      return Promise.resolve(layout);
    }

    let loading = loadingByKey.get(key);
    if (loading === undefined) {
      loading = getConverter()
        .then((loaded) => loaded.convertAfterLoading(latex, display))
        .then(
          (loadedLayout) => store(key, loadedLayout),
          (error: Error) => {
            failureByKey.set(key, error);
            throw error;
          },
        )
        .finally(() => loadingByKey.delete(key));
      loadingByKey.set(key, loading);
    }
    return loading;
  },

  subscribe,
};

function getKey(latex: string, display: boolean): string {
  return `${display ? "display" : "inline"}:${latex}`;
}

function store(key: string, layout: EquationLayout): EquationLayout {
  layoutByKey.set(key, layout);
  failureByKey.delete(key);
  return layout;
}

/** Whether MathJax stopped to load a font file, after which it can try again. */
function isRetry(error: unknown): boolean {
  return typeof error === "object" && error !== null && "retry" in error;
}

function getConverter(): Promise<Converter> {
  converterPromise ??= loadMathJax().then(
    (modules) => {
      const { mathjax, TeX, SVG, liteAdaptor, RegisterHTMLHandler, MathJaxNewcmFont } = modules;

      // Loads the font's less common characters from files that bundlers can find
      mathjax.asyncLoad = (file: string) => {
        const name = /\/dynamic\/([^/]+)\.js$/.exec(file)?.[1];
        const load = name === undefined ? undefined : FONT_FILES[name];
        return load === undefined
          ? Promise.reject(new Error(`Unknown font file: ${file}`))
          : load();
      };

      const adaptor = liteAdaptor();
      RegisterHTMLHandler(adaptor);
      const document = mathjax.document("", {
        InputJax: new TeX({ packages: TEX_PACKAGES }),
        // Without a font cache, each glyph is a path of its own rather than a reference to one
        OutputJax: new SVG({ fontData: MathJaxNewcmFont, fontCache: "none" }),
      });

      type Element = Parameters<typeof adaptor.childNodes>[0];
      const reader = adaptor as unknown as SvgReader<Element>;
      const toLayout = (container: Element): EquationLayout => {
        const svg = adaptor.childNodes(container).find((node) => adaptor.kind(node) === "svg");
        if (svg === undefined) {
          throw new Error("MathJax didn't make an SVG");
        }
        return getEquationLayout(reader, svg as Element);
      };

      converter = {
        convert: (latex, display) => toLayout(document.convert(latex, { display })),
        convertAfterLoading: async (latex, display) =>
          toLayout(await mathjax.handleRetriesFor(() => document.convert(latex, { display }))),
      };
      return converter;
    },
    (error: Error) => {
      failure = error;
      throw error;
    },
  );
  return converterPromise;
}
