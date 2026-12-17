import type * as FontModule from "@mathjax/mathjax-newcm-font/js/svg.js";
import type * as AdaptorModule from "@mathjax/src/js/adaptors/liteAdaptor.js";
import type * as HandlerModule from "@mathjax/src/js/handlers/html.js";
import type * as TeXModule from "@mathjax/src/js/input/tex.js";
import type * as CoreModule from "@mathjax/src/js/mathjax.js";
import type * as SVGModule from "@mathjax/src/js/output/svg.js";

export const MISSING_MATHJAX_MESSAGE =
  "Presenter.js equations need MathJax. Install it with: npm install @mathjax/src @mathjax/mathjax-newcm-font";

/** LaTeX packages that equations can use, beyond LaTeX's own commands. */
export const TEX_PACKAGES = ["base", "ams", "newcommand", "color", "boldsymbol"];

export interface MathJaxModules {
  readonly mathjax: typeof CoreModule.mathjax;
  readonly TeX: typeof TeXModule.TeX;
  readonly SVG: typeof SVGModule.SVG;
  readonly liteAdaptor: typeof AdaptorModule.liteAdaptor;
  readonly RegisterHTMLHandler: typeof HandlerModule.RegisterHTMLHandler;
  readonly MathJaxNewcmFont: typeof FontModule.MathJaxNewcmFont;
}

/**
 * Loads MathJax, which presentations install themselves when they have equations. Each module is
 * imported on its own, since a missing package can't be imported by name in every bundler.
 */
export async function loadMathJax(): Promise<MathJaxModules> {
  let modules: MathJaxModules;
  try {
    const [core, tex, svg, adaptor, handler, font] = await Promise.all([
      import("@mathjax/src/js/mathjax.js"),
      import("@mathjax/src/js/input/tex.js"),
      import("@mathjax/src/js/output/svg.js"),
      import("@mathjax/src/js/adaptors/liteAdaptor.js"),
      import("@mathjax/src/js/handlers/html.js"),
      import("@mathjax/mathjax-newcm-font/js/svg.js"),
      // LaTeX packages add themselves to MathJax when they're imported
      import("@mathjax/src/js/input/tex/base/BaseConfiguration.js"),
      import("@mathjax/src/js/input/tex/ams/AmsConfiguration.js"),
      import("@mathjax/src/js/input/tex/newcommand/NewcommandConfiguration.js"),
      import("@mathjax/src/js/input/tex/color/ColorConfiguration.js"),
      import("@mathjax/src/js/input/tex/boldsymbol/BoldsymbolConfiguration.js"),
    ]);
    modules = {
      mathjax: core.mathjax,
      TeX: tex.TeX,
      SVG: svg.SVG,
      liteAdaptor: adaptor.liteAdaptor,
      RegisterHTMLHandler: handler.RegisterHTMLHandler,
      MathJaxNewcmFont: font.MathJaxNewcmFont,
    };
  } catch (error) {
    throw new Error(MISSING_MATHJAX_MESSAGE, { cause: error });
  }

  // Production builds by Vite replace a missing package with an empty module rather than failing
  if (Object.values(modules).some((value) => value === undefined)) {
    throw new Error(MISSING_MATHJAX_MESSAGE);
  }
  return modules;
}
