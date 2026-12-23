import { Presentation } from "../../types/Presentation";
import { warnOnce } from "../core/warnOnce";
import { findPresentationProblems, getBuildLabel } from "./findPresentationProblems";

/** Logs a warning for likely mistakes that would otherwise have no visible explanation. */
export function warnAboutPresentation(presentation: Presentation): void {
  for (const { slideIndex, buildIndex = 0, message } of findPresentationProblems(presentation)) {
    const slide = presentation.slides[slideIndex ?? -1];
    warnOnce(
      slide === undefined
        ? message
        : `${getBuildLabel(slide, slideIndex!, buildIndex)}: ${message}`,
    );
  }
}
