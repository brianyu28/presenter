import type { Equation } from "../../equation/Equation";
import type { EquationTypesetter } from "../../equation/types/EquationTypesetter";
import { ObjectType } from "../../types/ObjectType";
import { Presentation } from "../../types/Presentation";
import { getPresentationObjects } from "./getPresentationObjects";

/** Returns every state of every equation in a presentation, including those that animations make. */
function getEquations(presentation: Presentation): Equation[] {
  return Array.from(getPresentationObjects(presentation)).filter(
    (object): object is Equation => object.objectType === ObjectType.EQUATION,
  );
}

/** Returns the typesetters that a presentation's equations use. */
export function getEquationTypesetters(presentation: Presentation): Set<EquationTypesetter> {
  return new Set(getEquations(presentation).map((equation) => equation.typesetter));
}

/**
 * Typesets every equation in a presentation, so that they're ready to draw. Rejects if a
 * typesetter can't load, such as when MathJax isn't installed.
 */
export async function prepareEquations(presentation: Presentation): Promise<void> {
  await Promise.all(
    getEquations(presentation).map(({ typesetter, latex, display }) =>
      typesetter.load(latex, display),
    ),
  );
}
