import { EquationLayout } from "./EquationLayout";

export type EquationTypesetting =
  | { readonly status: "ready"; readonly layout: EquationLayout }
  | { readonly status: "loading" }
  /** The typesetter couldn't load, such as when its packages aren't installed. */
  | { readonly status: "failed"; readonly error: Error };

/**
 * Turns LaTeX into shapes. Each equation carries one, so that Presenter.js can draw equations
 * without depending on the packages that typeset them.
 */
export interface EquationTypesetter {
  /** Typesets an equation now if it can, or starts loading what it needs. */
  readonly typeset: (latex: string, display: boolean) => EquationTypesetting;

  /** Typesets an equation once everything it needs has loaded. Rejects if the typesetter fails. */
  readonly load: (latex: string, display: boolean) => Promise<EquationLayout>;

  /** Calls a function whenever equations that were loading become ready to draw. */
  readonly subscribe: (listener: () => void) => () => void;
}
