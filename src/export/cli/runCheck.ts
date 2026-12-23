import { format } from "util";

import {
  findPresentationProblems,
  getBuildLabel,
  type PresentationProblem,
} from "../../utils/presentation/findPresentationProblems";
import { findDrawingProblems } from "./findDrawingProblems";
import { getCountText } from "./format";
import { loadProject } from "./loadProject";

/** Prints likely mistakes in the presentation in a directory, and returns how many there are. */
export async function runCheck(root: string): Promise<number> {
  const problems = new Map<string, PresentationProblem>();
  // The same thing is often wrong for several builds in a row, so only the first is kept
  const report = (problem: PresentationProblem) => {
    const key = `${problem.slideIndex} ${problem.message}`;
    if (!problems.has(key)) {
      problems.set(key, problem);
    }
  };

  // Warnings from drawing a slide, like about its Markdown, count as problems too
  const { warn } = console;
  console.warn = (...args) => report({ slideIndex: null, message: format(...args) });
  const project = await loadProject(root);
  try {
    for (const problem of findPresentationProblems(project.presentation)) {
      report(problem);
    }
    await findDrawingProblems(project, report);
  } finally {
    console.warn = warn;
    await project.server.close();
  }

  const { slides } = project.presentation;
  for (const [index, slide] of [null, ...slides].entries()) {
    const found = [...problems.values()].filter(
      ({ slideIndex }) => slideIndex === (slide === null ? null : index - 1),
    );
    if (found.length > 0) {
      console.log(slide === null ? "Presentation" : getBuildLabel(slide, index - 1, 0));
      for (const { buildIndex = 0, message } of found) {
        console.log(`  ${buildIndex === 0 ? "" : `Build ${buildIndex}: `}${message}`);
      }
      console.log();
    }
  }
  const count = problems.size === 0 ? "No problems" : getCountText(problems.size, "problem");
  console.log(`${count} on ${getCountText(slides.length, "slide")}`);
  return problems.size;
}
