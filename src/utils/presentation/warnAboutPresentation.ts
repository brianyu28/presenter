import { Image } from "../../objects/Image";
import { AnimationType } from "../../types/AnimationType";
import { ObjectType } from "../../types/ObjectType";
import { Presentation } from "../../types/Presentation";
import { Slide } from "../../types/Slide";
import { warnOnce } from "../core/warnOnce";
import { getImageUrlById } from "./getImageUrlById";
import { getInitialObjectState } from "./getObjectState";
import { getPresentationObjects } from "./getPresentationObjects";

/** Logs a warning for likely mistakes that would otherwise have no visible explanation. */
export function warnAboutPresentation(presentation: Presentation): void {
  warnAboutMissingImages(presentation);
  warnAboutMissingObjects(presentation);
  warnAboutDuplicateShortcuts(presentation);
}

function warnAboutMissingImages(presentation: Presentation): void {
  const urlById = getImageUrlById(presentation);
  for (const object of getPresentationObjects(presentation)) {
    if (object.objectType === ObjectType.IMAGE) {
      const { imageId } = object as Image;
      if (imageId && urlById[imageId] === undefined) {
        warnOnce(`Image ID "${imageId}" isn't in the presentation's image resources.`);
      }
    }
  }
}

function warnAboutMissingObjects(presentation: Presentation): void {
  presentation.slides.forEach((slide, slideIndex) => {
    const objectState = getInitialObjectState(slide);
    slide.animations.forEach((animations, animationIndex) => {
      for (const animation of [animations].flat()) {
        if (animation.type !== AnimationType.PAUSE && !objectState.has(animation.object)) {
          const build = getBuildLabel(slide, slideIndex, animationIndex + 1);
          warnOnce(`${build} animates a ${animation.object.objectType} that isn't on the slide.`);
        }
      }
    });
  });
}

function warnAboutDuplicateShortcuts(presentation: Presentation): void {
  const buildByShortcut = new Map<string, string>();

  presentation.slides.forEach((slide, slideIndex) => {
    [slide, ...slide.animations].forEach((shortcutSources, buildIndex) => {
      const build = getBuildLabel(slide, slideIndex, buildIndex);
      for (const { shortcut } of [shortcutSources].flat()) {
        for (const key of [shortcut ?? []].flat()) {
          const previousBuild = buildByShortcut.get(key);
          if (previousBuild !== undefined && previousBuild !== build) {
            warnOnce(`Shortcut "${key}" is used by both ${previousBuild} and ${build}.`);
          }
          buildByShortcut.set(key, build);
        }
      }
    });
  });
}

function getBuildLabel({ title }: Slide, slideIndex: number, buildIndex: number): string {
  const slideLabel = `Slide ${slideIndex + 1}${title === "" ? "" : ` (${title})`}`;
  return buildIndex === 0 ? slideLabel : `${slideLabel}, build ${buildIndex}`;
}
