import type { AgentRequest, SiteInfo } from "../../shared/protocol";
import { getAnimationName } from "../animation/animations";
import type { Editor } from "../editor";

/** Describes what's on the screen for an agent, and where the code for it is. */
export async function describeView(
  { build, pointing, position, selection, session, slide, source }: Editor,
  news: Iterable<string>,
): Promise<AgentRequest["view"]> {
  const { size, slides } = session!.presentation;
  const { animations, title } = slide!;
  const { buildIndex, slideIndex } = position;
  const { main } = selection;
  const [slideCall] = slide!.source
    ? [{ displayPath: slide!.source.file, line: slide!.source.line }]
    : await source.loadSlideCalls(slide!);
  if (main !== null) {
    await source.loadInfos(main.object);
  }
  const findOwnCode = (object: object) =>
    source.getLocations(object).find(({ library }) => library === null);

  const { parts } = build;
  const partNames = parts.map((part) =>
    `${getAnimationName(part)} ${"object" in part ? source.getLabel(part.object) : ""}`.trim(),
  );
  const buildSummary =
    parts.length === 0 ? "before any animations" : [...new Set(partNames)].join("; ");
  const [buildCall] = parts.flatMap((part) => findOwnCode(part) ?? []);
  return {
    slide:
      `Slide ${slideIndex + 1} of ${slides.length}${title ? ` “${title}”` : ""}` +
      `${describeLocation(slideCall)} (${size.width} × ${size.height})`,
    build: `Build ${buildIndex} of ${animations.length}: ${buildSummary}${describeLocation(buildCall)}`,
    selection: main && source.getLabel(main.object) + describeLocation(findOwnCode(main.object)),
    news: [...news],
    area: pointing.area?.slideIndex === slideIndex ? pointing.getAreaText() : null,
  };
}

/** Returns a short description of what's on the screen, to show next to a message about it. */
export function summarizeView({ position, selection, source }: Editor): string {
  const { buildIndex, slideIndex } = position;
  return [
    `Slide ${slideIndex + 1}`,
    buildIndex > 0 && `build ${buildIndex}`,
    selection.main && source.getLabel(selection.main.object),
  ]
    .filter(Boolean)
    .join(" · ");
}

function describeLocation(location: Pick<SiteInfo, "displayPath" | "line"> | undefined): string {
  return location === undefined ? "" : `, ${location.displayPath}:${location.line}`;
}
