import { Located, Node } from "./ast";
import { getRootIdentifier } from "./declarations";
import { findScope } from "./scopes";
import { getCalleeName, SourceModule } from "./SourceModules";

/**
 * The parts of Presenter.js that the editor finds in a presentation's code by name. If a new version
 * of Presenter.js changes any of these, this is the one place where the editor has to change too.
 * The runtime relies on how slides are drawn, which is in `runtime/runtime.ts`.
 */
export const PRESENTER = {
  /** The package that everything is imported from */
  package: "presenter",
  slide: "Slide",
  /** Adds objects and animations to a slide that a template creates */
  extendSlide: "extendSlide",
  group: "Group",
  text: "Text",
  color: "Color",
  image: "Image",
  anchor: "Anchor",
  animate: "Animate",
  /** The presentation's audio, which is its `soundtrack` */
  soundtrack: "Soundtrack",
  /** What draws a presentation in a browser, which the editor watches to see what's drawn */
  renderer: "BrowserCanvasRenderer",
} as const;

/** The parts of Presenter.js 3D that the editor writes code for. */
export const PRESENTER_3D = {
  package: "presenter/3d",
  scene: "ThreeScene",
  model: "ThreeModel",
  modelNode: "ThreeModelNode",
  toneMapping: "ThreeToneMapping",
} as const;

/** The options of a slide that list what's on it and how it's animated. */
export const SLIDE_LISTS = { objects: "objects", animations: "animations" } as const;

export type SlideListKey = keyof typeof SLIDE_LISTS;

/** Animations that say what they change, like `Animate(box, { x: 900 })`. */
export const CHANGING_ANIMATIONS: readonly string[] = ["Animate", "Update"];

/** Which argument has the options of each of Presenter.js's animations. */
export const ANIMATION_OPTIONS_INDEXES: Readonly<Record<string, number>> = {
  Animate: 2,
  Update: 2,
  FadeIn: 1,
  FadeOut: 1,
  Show: 1,
  Hide: 1,
  Pause: 1,
};

/** Components from Presenter.js itself that can be added from the toolbar. */
export const PRESENTER_COMPONENTS: readonly string[] = [
  "Text",
  "Rectangle",
  "Circle",
  "Line",
  "Arrow",
];

/**
 * Components that come from parts of Presenter.js which are imported on their own, like
 * `presenter/equation`, by where they're imported from.
 */
export const PRESENTER_ENTRY_COMPONENTS: Readonly<Record<string, readonly string[]>> = {
  "presenter/equation": ["Equation"],
};

/** Properties that components take as their first argument, like the text in `Text("Hello")`. */
export const CONTENT_KEYS: readonly string[] = ["text", "latex"];

/**
 * The property of text objects that's a number to show instead of their text. It's their first
 * argument when it's a number, like `Text(85)`, which is where `CONTENT_KEYS` are too.
 */
export const TEXT_VALUE_KEY = "value";

/** Options of components that aren't shown, since they're set in other ways. */
export const IGNORED_OPTIONS: ReadonlySet<string> = new Set([
  "objectType",
  SLIDE_LISTS.objects,
  SLIDE_LISTS.animations,
  "extras",
]);

/**
 * Whether a call is to one of Presenter.js's functions, like `Slide(…)`, by its name. A function
 * that the file itself defines with the same name is its own, so it doesn't count. Imported ones do,
 * since presentations often pass Presenter.js's functions along through files of their own.
 */
export function isPresenterCall(module: SourceModule, call: Node, name: string): boolean {
  if (call.type !== "CallExpression" || getCalleeName(call.callee) !== name) {
    return false;
  }
  const root = getRootIdentifier(call.callee as Located);
  const scope = root && findScope(module, root, root.name);
  if (!root || scope === null) {
    return true;
  }
  return (
    scope.type === "Program" &&
    scope.body.some(
      (statement) =>
        statement.type === "ImportDeclaration" &&
        statement.specifiers.some(({ local }) => local.name === root.name),
    )
  );
}
