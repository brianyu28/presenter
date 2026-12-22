import { existsSync, readFileSync } from "fs";
import { imageSize } from "image-size";
import { createRequire } from "module";
import path from "path";
import { pathToFileURL } from "url";
import type { ResolvedConfig, Rollup } from "vite";

import { parseMarkdownSlides } from "../markdown/parseMarkdownSlides";
import { getSlideOptions } from "../markdown/slideOptions";
import { MarkdownCodeVersion } from "../markdown/types/MarkdownSlide";
import { isUrl } from "../utils/image/isUrl";

export interface PresenterMarkdownOptions {
  /** A file whose default export is a `defineSlideTheme()`, from the project's directory. */
  readonly theme?: string;
}

/** The theme that `presenter-code` colors code with by default, and its color for plain text. */
const CODE_THEME = "github-dark";
const CODE_COLOR = "#e1e4e8";

/** What the module for a Markdown file sends to Vite if its slides can't be made in the browser. */
export const MARKDOWN_ERROR_EVENT = "presenter:markdown-error";

/** Turns a Markdown file into a module whose default export is a list of its slides. */
export async function transformMarkdownSlides(
  plugin: Rollup.TransformPluginContext,
  source: string,
  id: string,
  { publicDir, root }: ResolvedConfig,
  options: PresenterMarkdownOptions,
): Promise<string> {
  const file = path.relative(root, id).replaceAll("\\", "/");
  const directory = path.dirname(id);
  const slides = parseMarkdownSlides(source, file);
  const blocks = slides.flatMap(({ regions }) => Object.values(regions).flat());
  const imports = ['import { createMarkdownSlides } from "presenter/markdown";'];
  const props = [`file: ${JSON.stringify(file)}`];

  // The options at the start of a file can have a theme for all of its slides
  const { theme: ownTheme, ...firstOptions } = slides[0]?.options ?? {};
  if (ownTheme !== undefined) {
    slides[0] = { ...slides[0]!, options: firstOptions };
  }
  const themeFile =
    ownTheme !== undefined
      ? path.join(directory, ownTheme)
      : options.theme && path.resolve(root, options.theme);
  if (themeFile) {
    checkExists(themeFile, ownTheme);
    imports.push(`import theme from ${JSON.stringify(themeFile)};`);
    props.push("theme");
  } else {
    // A theme can have layouts of its own, so with one, this waits until the slides are made
    slides.forEach((slide) => getSlideOptions(slide, file));
  }

  const images = blocks.flatMap((block) => (block.type === "image" ? [block.path] : []));
  const imageProps = [...new Set(images)].map((image, index) => {
    if (isUrl(image)) {
      fail(image, `${image} needs to be a file, so download it first.`);
    }
    // Paths that start with a slash are from the public directory, as they are in code
    const isPublic = image.startsWith("/");
    const imagePath = attempt(image, () => decodeURI(image));
    const imageFile = path.join(isPublic ? publicDir : directory, imagePath);
    checkExists(imageFile, image);
    plugin.addWatchFile(imageFile);
    if (!isPublic) {
      imports.push(`import image${index} from ${JSON.stringify(imageFile)};`);
    }
    const url = isPublic ? JSON.stringify(imagePath) : `image${index}`;
    const size = attempt(image, () => imageSize(readFileSync(imageFile)));
    const { height, orientation = 1, width } = size;
    // Photos can be stored on their side, with a note of which way up they go
    const [shownWidth, shownHeight] = orientation > 4 ? [height, width] : [width, height];
    return `${JSON.stringify(image)}: { url: ${url}, width: ${shownWidth}, height: ${shownHeight} }`;
  });
  props.push(`images: { ${imageProps.join(", ")} }`);

  if (blocks.some(({ type }) => type === "equation")) {
    imports.push('import { Equation } from "presenter/equation";');
    props.push("Equation");
  }

  const code = blocks.flatMap((block) => (block.type === "code" ? block.versions : []));
  if (code.length > 0) {
    if (findPackage("presenter-code", id) === null) {
      plugin.warn("Install presenter-code and shiki to highlight code.");
    } else {
      imports.push('import { Code } from "presenter-code";');
      props.push("Code");
      await highlightCode(code, id, (message) => plugin.warn(message));
    }
  }

  return `${imports.join("\n")}

function createSlides() {
  try {
    return createMarkdownSlides(${JSON.stringify(slides)}, { ${props.join(", ")} });
  } catch (error) {
    import.meta.hot?.send("${MARKDOWN_ERROR_EVENT}", { message: error.message });
    throw error;
  }
}

export default createSlides();
`;

  function checkExists(neededFile: string, text = ""): void {
    if (!existsSync(neededFile)) {
      fail(text, `${neededFile} doesn't exist.`);
    }
  }

  /** Runs something for an image, saying where the image is if that doesn't work. */
  function attempt<T>(image: string, run: () => T): T {
    try {
      return run();
    } catch (error) {
      return fail(image, `${image} can't be used: ${(error as Error).message}`);
    }
  }

  /** Throws an error for the first line that has some text. */
  function fail(text: string, message: string): never {
    const line = source.slice(0, source.indexOf(text)).split("\n").length;
    throw new Error(`${file}:${line}: ${message}`);
  }
}

/** Adds colors to code, so that the presentation doesn't need Shiki in the browser. */
async function highlightCode(
  versions: readonly MarkdownCodeVersion[],
  id: string,
  warn: (message: string) => void,
): Promise<void> {
  const shikiPath = findPackage("shiki", id);
  if (shikiPath === null) {
    warn("Install shiki to highlight code.");
    return;
  }
  const { codeToTokensBase } = (await import(
    /* @vite-ignore */ pathToFileURL(shikiPath).href
  )) as Shiki;
  for (const version of versions) {
    try {
      const { code, language: lang } = version;
      const lines = await codeToTokensBase(code, { lang, theme: CODE_THEME });
      const colored = lines.map((line) =>
        line.map(({ color = CODE_COLOR, content }) => [content, color]),
      );
      Object.assign(version, { lines: colored });
    } catch {
      warn(`Shiki doesn't have a language called "${version.language}".`);
    }
  }
}

/** The part of Shiki that highlights code. */
interface Shiki {
  codeToTokensBase(
    code: string,
    options: { lang: string; theme: string },
  ): Promise<{ content: string; color?: string }[][]>;
}

/** Returns where a package is for a file that imports it, or `null` if it isn't installed. */
function findPackage(name: string, importer: string): string | null {
  try {
    return createRequire(importer).resolve(name);
  } catch {
    return null;
  }
}
