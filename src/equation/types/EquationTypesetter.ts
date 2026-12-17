import { LoadingStatus, ObjectLoader } from "../../types/ObjectLoader";
import { EquationLayout } from "./EquationLayout";

export type EquationTypesetting = LoadingStatus<{ readonly layout: EquationLayout }>;

/**
 * Turns LaTeX into shapes. Each equation carries one, so that Presenter.js can draw equations
 * without depending on the packages that typeset them.
 */
export interface EquationTypesetter extends ObjectLoader {
  /** Typesets an equation now if it can, or starts loading what it needs. */
  readonly typeset: (latex: string, display: boolean) => EquationTypesetting;

  /** Typesets an equation once everything it needs has loaded. Rejects if the typesetter fails. */
  readonly load: (latex: string, display: boolean) => Promise<EquationLayout>;
}
