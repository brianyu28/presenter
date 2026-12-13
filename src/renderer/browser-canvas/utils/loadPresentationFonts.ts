import { Text } from "../../../objects/Text";
import { AnimationType } from "../../../types/AnimationType";
import { ObjectType } from "../../../types/ObjectType";
import { Presentation } from "../../../types/Presentation";
import { Slide } from "../../../types/Slide";
import { SlideObject } from "../../../types/SlideObject";
import { getTextStyleFromText } from "../../../utils/objects/text/getTextStyleFromText";
import { getTextUnitsFromTextContent } from "../../../utils/objects/text/getTextUnitsFromTextContent";
import { getObjectChildren } from "../../../utils/presentation/getObjectChildren";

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
export function getCharactersByFont(presentation: Presentation): Map<string, Set<string>> {
  const charactersByFont = new Map<string, Set<string>>();

  for (const slide of presentation.slides) {
    for (const text of getTextVariations(slide)) {
      const textStyle = getTextStyleFromText(text);

      for (const unit of getTextUnitsFromTextContent(text.text).flat()) {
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
  }

  return charactersByFont;
}

/** Returns all text objects on a slide, along with each version of them created by animations. */
function getTextVariations(slide: Slide): Text[] {
  const textObjects = new Set<SlideObject>();

  function addTextObjects(object: SlideObject): void {
    if (object.objectType === ObjectType.TEXT) {
      textObjects.add(object);
    }
    getObjectChildren(object).forEach(addTextObjects);
  }
  slide.objects.forEach(addTextObjects);

  const variations = Array.from(textObjects) as Text[];
  for (const animation of slide.animations.flat()) {
    if (animation.type !== AnimationType.PAUSE && textObjects.has(animation.object)) {
      variations.push({ ...animation.object, ...animation.props } as Text);
    }
  }
  return variations;
}
