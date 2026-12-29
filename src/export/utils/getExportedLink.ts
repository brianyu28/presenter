import { Link } from "../../types/Link";
import { Presentation } from "../../types/Presentation";
import { findSlideIndex } from "../../utils/link/findSlideIndex";
import { getProtocol, getUsableLink } from "../../utils/link/webAddress";
import { getKeySlideBuildIndices } from "../../utils/slide/getKeySlideBuildIndices";

/** Where a link goes in a file: a web address, or one of the file's own pages, starting at 0. */
export type ExportedLink = { readonly url: string } | { readonly page: number };

/**
 * Returns where a link goes in a file with a page for each build that's exported, or `null` if it
 * doesn't go anywhere there, like one to a path on the presentation's own website.
 */
export function getExportedLink(
  link: Link | null | undefined,
  { slides }: Presentation,
): ExportedLink | null {
  const usableLink = getUsableLink(link);
  if (usableLink === null) {
    return null;
  }
  if (typeof usableLink === "string") {
    return getProtocol(usableLink) === null ? null : { url: new URL(usableLink).href };
  }

  const { build = 0, slide } = usableLink;
  const slideIndex = findSlideIndex(slides, slide);
  const builds = slideIndex === -1 ? [] : getKeySlideBuildIndices(slides[slideIndex]!);
  if (builds.length === 0) {
    return null;
  }
  const pagesBefore = slides
    .slice(0, slideIndex)
    .reduce((count, other) => count + getKeySlideBuildIndices(other).length, 0);
  // The build itself might not be exported, so this is the first page that has got to it
  const page = builds.findIndex((buildIndex) => buildIndex >= build);
  return { page: pagesBefore + (page === -1 ? builds.length - 1 : page) };
}
