import { Text } from "../../../objects/Text";
import { ObjectType } from "../../../types/ObjectType";
import { Presentation } from "../../../types/Presentation";
import { getTextLines } from "../../../utils/objects/text/getTextLines";
import { getTextStyleFromText } from "../../../utils/objects/text/getTextStyleFromText";
import { getPresentationObjects } from "../../../utils/presentation/getPresentationObjects";

/**
 * Loads the web fonts used by a presentation's text. Browsers only load a web font once something
 * uses it, and text drawn to a canvas before then permanently uses a fallback font.
 */
export async function loadPresentationFonts(presentation: Presentation): Promise<void> {
  // Not available in every environment, e.g. jsdom
  const fonts = document.fonts as FontFaceSet | undefined;
  if (fonts === undefined) {
    return;
  }

  await Promise.all(
    Array.from(getCharactersByFont(presentation), async ([font, characters]) => {
      try {
        // Fonts can be split into files by character, so specify which characters are needed
        await fonts.load(font, Array.from(characters).join(""));
      } catch (error) {
        console.warn(`Could not load font: ${font}`, error);
      }
    }),
  );
}

/** Returns the characters drawn in each font, with fonts in the format of CSS's `font` property. */
function getCharactersByFont(presentation: Presentation): Map<string, Set<string>> {
  const charactersByFont = new Map<string, Set<string>>();

  for (const object of getPresentationObjects(presentation)) {
    if (object.objectType !== ObjectType.TEXT) {
      continue;
    }

    const text = object as Text;
    const textStyle = getTextStyleFromText(text);

    const units = getTextLines(text.text).flatMap(({ marker, units }) =>
      marker === null ? units : [marker, ...units],
    );

    for (const unit of units) {
      const { fontFamily, fontStyle, fontWeight } = { ...textStyle, ...unit };
      // Font size doesn't affect which font is loaded, but is required by the format
      const font = `${fontStyle} ${fontWeight} 16px ${fontFamily}`;

      const characters = charactersByFont.get(font) ?? new Set();
      for (const character of unit.text) {
        characters.add(character);
      }
      charactersByFont.set(font, characters);
    }
  }

  return charactersByFont;
}
