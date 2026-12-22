import type ts from "typescript";

import { Placement } from "../shared/protocol";
import { getOptionType, getTitle, isOptionsObject, Project, TypeScript } from "./componentTypes";

const MAX_DEPTH = 4;

/** Writes code for values that a component needs. */
export class DefaultCode {
  constructor(
    private readonly ts: TypeScript,
    private readonly project: Project,
    private readonly placement: Placement | null,
    private readonly addImport: (name: string) => string,
  ) {}

  /** Returns code for a value, or null if there's no way to choose one. */
  create(type: ts.Type, name: string, depth = 0): string | null {
    const { checker } = this.project;
    const optionType = getOptionType(this.ts, this.project, type);
    switch (optionType.kind) {
      case "string":
      case "text":
        return JSON.stringify(
          /^(content|text)$/.test(name) ? "Text" : name === "latex" ? "x^2" : getTitle(name),
        );
      case "number":
        return String(this.createNumber(name));
      case "boolean":
        return "false";
      case "color":
        return `${this.addImport("Color")}.BLACK`;
      case "choice": {
        const { constant, value } = optionType.choices[0]!;
        return constant === null
          ? JSON.stringify(value)
          : `${this.addImport(constant.name)}.${constant.member}`;
      }
    }

    if (depth > MAX_DEPTH) {
      return null;
    }
    if (type.isUnion()) {
      for (const member of type.types) {
        const code = this.create(member, name, depth + 1);
        if (code !== null) {
          return code;
        }
      }
      return null;
    }
    if (checker.isTupleType(type)) {
      const items = checker
        .getTypeArguments(type as ts.TypeReference)
        .map((itemType) => this.create(itemType, name, depth + 1));
      return items.includes(null) ? null : `[${items.join(", ")}]`;
    }
    if (checker.isArrayLikeType(type)) {
      const itemType = checker.getIndexTypeOfType(type, this.ts.IndexKind.Number);
      return itemType ? this.createList(checker.getNonNullableType(itemType), name, depth) : null;
    }
    if (!isOptionsObject(this.ts, checker, type)) {
      return null;
    }
    return this.createObject(type, depth, []);
  }

  /** Whether an object has properties that say where something is. */
  canPlace(type: ts.Type): boolean {
    return this.getPlacedKey(type) !== null;
  }

  /** Returns code for an object that has everything it requires, and puts something in place. */
  createPlacedObject(
    type: ts.Type,
    isFromPresenter: boolean,
    starter: readonly string[] = [],
  ): string {
    const { checker } = this.project;
    const key = this.getPlacedKey(type);
    const properties = this.getPlacedProperties(
      key === "" || key === null
        ? type
        : checker.getNonNullableType(this.getPropertyType(type, key)!),
      isFromPresenter,
    );
    const placed = key ? [`${key}: { ${properties.join(", ")} }`] : properties;
    // Something that starts out hidden couldn't be seen to move or configure it
    const shown = checker
      .getPropertiesOfType(type)
      .filter(({ name }) => /^show\w*AtStart$/.test(name))
      .map(({ name }) => `${name}: true`);
    const extra = [...starter, ...placed, ...shown];
    return this.createObject(type, 0, extra) ?? `{ ${extra.join(", ")} }`;
  }

  /** Returns where an object has a position: in itself, in one of its properties, or nowhere. */
  private getPlacedKey(type: ts.Type): string | null {
    const { checker } = this.project;
    if (!isOptionsObject(this.ts, checker, type)) {
      return null;
    }
    const hasPosition = (candidate: ts.Type) =>
      [
        ["x", "y"],
        ["startX", "startY", "endX", "endY"],
      ].some((keys) => keys.every((key) => candidate.getProperty(key) !== undefined));
    if (hasPosition(type)) {
      return "";
    }
    const keys = ["groupProps", "gridProps", "props"].filter((key) => {
      const propertyType = this.getPropertyType(type, key);
      return propertyType && hasPosition(checker.getNonNullableType(propertyType));
    });
    return keys[0] ?? null;
  }

  private getPlacedProperties(type: ts.Type, isFromPresenter: boolean): string[] {
    const { height, isBox = false, width, x, y } = this.placement!;
    const has = (key: string) => type.getProperty(key) !== undefined;
    // A text box is the placement's size, with its text in the middle, like a shape in other editors
    if (isBox && has("fontSize") && has("backgroundColor")) {
      const padding = Math.round(height / 10);
      return [
        `anchor: ${this.addImport("Anchor")}.CENTER`,
        `x: ${x}`,
        `y: ${y}`,
        `width: ${width}`,
        `height: ${height}`,
        `alignment: ${this.addImport("Alignment")}.CENTER`,
        `verticalAlignment: ${this.addImport("VerticalAlignment")}.MIDDLE`,
        `backgroundColor: ${this.addImport("Color")}("#e2e8f0")`,
        `cornerRadius: ${padding}`,
        `paddingX: ${padding}`,
        `paddingY: ${padding}`,
      ];
    }
    if (has("startX")) {
      const startX = Math.round(x - width / 2);
      return [`startX: ${startX}`, `startY: ${y}`, `endX: ${startX + width}`, `endY: ${y}`];
    }
    // Text starts where it's placed and grows to the right as it's typed, like in other editors.
    // Charts and tables have text too, but are centered like other objects.
    const isLeft = has("anchor") && has("fontSize") && !has("data") && !has("rows");
    return [
      ...(has("anchor")
        ? [`anchor: ${this.addImport("Anchor")}.${isLeft ? "LEFT" : "CENTER"}`]
        : []),
      `x: ${isLeft ? Math.round(x - width / 2) : x}`,
      `y: ${y}`,
      // Text and libraries' own components have sizes that already make sense
      ...(isFromPresenter && has("height") && !has("text") && !has("fontSize")
        ? [`width: ${width}`, `height: ${height}`]
        : []),
      ...(isFromPresenter && has("radius") ? [`radius: ${Math.round(height / 2)}`] : []),
    ];
  }

  private createObject(type: ts.Type, depth: number, placed: string[]): string | null {
    const { checker } = this.project;
    const placedKeys = placed.map((property) => property.split(":")[0]);
    const properties = checker
      .getPropertiesOfType(type)
      .filter(
        ({ flags, name }) => !(flags & this.ts.SymbolFlags.Optional) && !placedKeys.includes(name),
      )
      .map((property) => {
        const propertyType = checker.getNonNullableType(
          checker.getTypeOfSymbolAtLocation(property, this.project.mainFile),
        );
        const code = this.create(propertyType, property.name, depth + 1);
        return code && `${property.name}: ${code}`;
      });
    const items = [...properties, ...placed];
    return items.includes(null) ? null : items.length === 0 ? "{}" : `{ ${items.join(", ")} }`;
  }

  private createList(itemType: ts.Type, name: string, depth: number): string | null {
    const { checker } = this.project;
    const { kind } = getOptionType(this.ts, this.project, itemType);
    if (kind === "number") {
      return "[1, 2, 3]";
    }
    if (kind === "string" || kind === "text") {
      return `["A", "B", "C"]`;
    }
    const item = this.create(itemType, name.replace(/s$/, ""), depth + 1);
    const count = checker.isArrayLikeType(itemType) ? 2 : 1;
    return item && `[${Array(count).fill(item).join(", ")}]`;
  }

  private createNumber(name: string): number {
    const { height, width, x, y } = this.placement ?? { x: 0, y: 0, width: 100, height: 100 };
    const numbers: Record<string, number> = {
      x,
      y,
      width,
      height,
      startX: Math.round(x - width / 2),
      startY: y,
      endX: Math.round(x + width / 2),
      endY: y,
    };
    return numbers[name] ?? 1;
  }

  private getPropertyType(type: ts.Type, key: string): ts.Type | null {
    const symbol = type.getProperty(key);
    const { checker, mainFile } = this.project;
    return symbol ? checker.getTypeOfSymbolAtLocation(symbol, mainFile) : null;
  }
}
