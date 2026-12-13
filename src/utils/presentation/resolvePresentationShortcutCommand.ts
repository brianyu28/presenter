import { ShortcutConfig, ShortcutState } from "../../types/ShortcutState";

/**
 * Returns the slide and build that a command refers to, or `null` if the command is neither a
 * configured shortcut nor the number of an existing slide.
 */
export function resolvePresentationShortcutCommand(
  { previousPosition, shortcuts }: ShortcutState,
  command: string,
  slideCount: number,
): ShortcutConfig | null {
  const shortcutConfig = shortcuts[command];
  if (shortcutConfig !== undefined) {
    return shortcutConfig;
  }

  if (command === "b") {
    return previousPosition;
  }

  if (/^\d+$/.test(command)) {
    const slideIndex = Number(command) - 1;
    if (slideIndex >= 0 && slideIndex < slideCount) {
      return { slideIndex, buildIndex: 0 };
    }
  }

  return null;
}
