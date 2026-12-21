import type { SlideObject } from "presenter";

import type { Editor } from "../editor";

/** A property that's shown with a new value before it's in the code. */
interface PropertyPreview {
  readonly key: string;
  readonly props: Record<string, unknown>;
  readonly value: unknown;
  readonly initialValue: unknown;
  /** Whether nothing set the property before */
  readonly isNew: boolean;
}

/** Shows changes on the slide before they're in the code. */
export class Preview {
  private changes: PropertyPreview[] = [];

  constructor(private readonly editor: Editor) {}

  get isShowing(): boolean {
    return this.changes.length > 0;
  }

  /** Shows objects with different properties, in place of anything that was previewed before. */
  show(...entries: { object: SlideObject; values: Record<string, unknown> }[]): void {
    this.remove();
    this.editor.playback.cancel();
    this.changes = entries.flatMap(({ object, values }) =>
      Object.entries(values).map(([key, value]) => {
        const { currentValue, holder, isNew } = this.editor.source.getTarget(object, key);
        const { props } = holder;
        // An animation that gives a text object text replaces its number without setting it
        const isAdded = isNew || !(key in props);
        return { key, props, value, initialValue: currentValue, isNew: isAdded };
      }),
    );
    this.apply();
    this.editor.refresh();
  }

  /** Puts everything back to how it is in the code. */
  clear(): void {
    if (this.isShowing) {
      this.remove();
      this.changes = [];
      this.editor.refresh();
    }
  }

  /** Forgets what was previewed, since the objects that it was for are gone. */
  forget(): void {
    this.changes = [];
  }

  /** Does something with objects how they are in the code, without drawing them that way. */
  withoutPreview<T>(action: () => T): T {
    this.remove();
    try {
      return action();
    } finally {
      this.apply();
    }
  }

  private apply(): void {
    for (const { key, props, value } of this.changes) {
      props[key] = value;
    }
  }

  private remove(): void {
    this.changes.forEach(restoreProperty);
  }
}

/** Puts a property back to how it was, or removes it if it wasn't there. */
export function restoreProperty({
  initialValue,
  isNew,
  key,
  props,
}: Pick<PropertyPreview, "initialValue" | "isNew" | "key" | "props">): void {
  if (isNew) {
    delete props[key];
  } else {
    props[key] = initialValue;
  }
}
