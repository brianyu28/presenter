import type { CallExpression } from "@babel/types";

import {
  AnimationMethod,
  AnimationPlace,
  Api,
  BuildItem,
  HistoryState,
  ListItem,
  NewAnimation,
  ObjectReference,
} from "../shared/protocol";
import { getVariables, Located, walk, withoutTypes } from "./ast";
import { findBinding, findScope, getAncestors, getName } from "./bindings";
import {
  addProperties,
  getStartWithComments,
  getUnusedName,
  insertAfterItem,
  insertBeforeItem,
  insertIntoList,
  removeFromList,
} from "./codeEdits";
import { ComponentCatalog, MethodSource } from "./ComponentCatalog";
import { Declaration, findDeclaration, getRootIdentifier } from "./declarations";
import { EditorError } from "./EditorError";
import { removeUnused } from "./removeUnused";
import {
  addSlideProperty,
  Draft,
  FoundListItem,
  getMostCommon,
  getStatement,
  getStatementStart,
  getVariableName,
  SlideCode,
} from "./SlideCode";
import { getCalleeName, SourceModule, SourceModules } from "./SourceModules";
import { getStaticValue } from "./traceProperties";

type Request<K extends keyof Api> = Parameters<Api[K]>[0];

/** Which argument has the options of each of Presenter.js's animations. */
const OPTIONS_INDEXES: Record<string, number> = {
  Animate: 2,
  Update: 2,
  FadeIn: 1,
  FadeOut: 1,
  Show: 1,
  Hide: 1,
  Pause: 1,
};

/** An object's code, in a form that an animation can use. */
interface ObjectCode {
  readonly text: string;
  /** The definition of the variable that the code uses, if there is one in the same file */
  readonly declaration: Declaration | null;
}

/** Adds, removes, and rearranges a slide's animations by changing the code that creates them. */
export class AnimationEditor {
  constructor(
    private readonly modules: SourceModules,
    private readonly slideCode: SlideCode,
    private readonly catalog: ComponentCatalog,
  ) {}

  getAnimationMethods({ object, slide }: Request<"getAnimationMethods">): AnimationMethod[] {
    const { call, module } = this.slideCode.getCall(slide);
    const found = this.findObject(module, call, object);
    return this.getMethods(module, found?.declaration ?? null).map(({ description, name }) => ({
      name,
      description,
    }));
  }

  addAnimation({
    animation,
    changes,
    place,
    slide,
  }: Request<"addAnimation">): Promise<HistoryState> {
    const { call, module } = this.slideCode.getCall(slide);
    const draft = this.slideCode.createDraft(module);
    const text = this.createAnimation(draft, call, animation, place);
    this.insert(draft, call, place, [text]);
    return this.slideCode.apply(draft, [], changes);
  }

  moveAnimation({ build, part, place, slide }: Request<"moveAnimation">): Promise<HistoryState> {
    const { call, module } = this.slideCode.getCall(slide);
    const draft = this.slideCode.createDraft(module);
    const found = this.findAnimation(build, part);
    if (found.module !== module) {
      throw new EditorError("This animation comes from a different file, so it can't be moved.");
    }
    const { element } = found;
    const { code } = module;
    const getText = (node: Located) => code.slice(node.start, node.end);
    const getComments = (node: Located) => {
      const comments = code.slice(getStartWithComments(code, node), node.start);
      return comments && `\n${comments}`;
    };
    const value = withoutTypes(element);
    const isWholeBuild = part === null;
    const isArray = isWholeBuild && value.type === "ArrayExpression";
    const texts = isArray
      ? (value.elements as Located[]).map((node) => getComments(node) + getText(node))
      : [(isWholeBuild && build.isList ? "..." : "") + getText(element)];
    texts[0] = getComments(element) + (texts[0] ?? "");
    this.remove(draft, build, found);
    this.insert(draft, call, place, texts);
    return this.slideCode.apply(draft);
  }

  removeAnimation({ build, changes, part }: Request<"removeAnimation">): Promise<HistoryState> {
    const found = this.findAnimation(build, part);
    const draft = this.slideCode.createDraft(found.module);
    this.remove(draft, build, found);
    removeUnused(draft.output, found.module, [found.element], { areObjects: false });
    return this.slideCode.apply(draft, [], changes);
  }

  setAnimationOption({
    imports,
    key,
    site,
    text: newText,
  }: Request<"setAnimationOption">): Promise<HistoryState> {
    const { call, module } = this.slideCode.getCall(site);
    const name = getCalleeName(call.callee) ?? "";
    const index = OPTIONS_INDEXES[name];
    if (index === undefined) {
      throw new EditorError("This can only be changed in the code.");
    }
    const draft = this.slideCode.createDraft(module);
    const text = draft.imports.addCode(imports, newText);
    const args = call.arguments as Located[];

    if (name === "Pause" && key === "duration") {
      if (args[0] === undefined) {
        draft.output.appendLeft(call.end - 1, text);
      } else {
        draft.output.update(args[0].start, args[0].end, text);
      }
      return this.slideCode.apply(draft);
    }
    const options = args[index];
    if (options === undefined) {
      if (args.length < index) {
        throw new EditorError("This can only be changed in the code.");
      }
      draft.output.appendLeft(args.at(-1)!.end, `, { ${key}: ${text} }`);
      return this.slideCode.apply(draft);
    }

    const value = withoutTypes(options);
    const { end, start } = value;
    if (value.type === "ObjectExpression") {
      const property = value.properties.findLast(
        (candidate) => candidate.type === "ObjectProperty" && getName(candidate.key) === key,
      ) as Located | undefined;
      if (property !== undefined) {
        draft.output.update(property.start, property.end, `${key}: ${text}`);
        return this.slideCode.apply(draft);
      }
    } else if (this.isNumber(module, value)) {
      // Options can be only a duration, like `FadeIn(title, 800)`
      const duration = module.code.slice(start, end);
      draft.output.update(
        options.start,
        options.end,
        key === "duration" ? text : `{ duration: ${duration}, ${key}: ${text} }`,
      );
      return this.slideCode.apply(draft);
    }
    addProperties(draft.output, module, {
      type: "add-properties",
      module: module.key,
      target: value.type === "ObjectExpression" ? "object" : "expression",
      start,
      end,
      path: [],
      properties: [{ key, text }],
    });
    return this.slideCode.apply(draft);
  }

  // Creating

  /** Returns code for an animation, after adding anything that it needs. */
  private createAnimation(
    draft: Draft,
    call: Located<CallExpression>,
    animation: NewAnimation,
    place: AnimationPlace,
  ): string {
    const { module } = draft;
    if (animation.type === "Pause") {
      return `${this.importAnimation(draft, "Pause")}(${Number(animation.duration)})`;
    }
    const object = this.findObject(module, call, animation.object);
    if (animation.type === "method") {
      const method = this.getMethods(module, object?.declaration ?? null).find(
        ({ name }) => name === animation.name,
      );
      if (method === undefined) {
        throw new EditorError("This animation isn't available any more.");
      }
      const { name: variable } = object!.declaration!.declarator.id as { name: string };
      this.removeStartOption(draft, object!.declaration!, method.name);
      const text = `${variable}.${method.name}(${method.createArguments((name) =>
        draft.imports.add("presenter", name),
      )})`;
      return method.isList && place.type === "part" ? `...${text}` : text;
    }

    const objectText = object?.text ?? this.extractObject(draft, call, animation.object);
    if (animation.type !== "Animate") {
      return `${this.importAnimation(draft, animation.type)}(${objectText})`;
    }
    const properties = animation.properties
      .map(({ key, text }) => `${key}: ${draft.imports.addCode(animation.imports, text)}`)
      .join(", ");
    const props = properties === "" ? "{}" : `{ ${properties} }`;
    const options =
      this.findUsualOptions(module, call) ??
      `{ duration: 1000, easing: ${draft.imports.add("presenter", "Easing")}.CUBIC }`;
    return `${this.importAnimation(draft, "Animate")}(${objectText}, ${props}, ${options})`;
  }

  /** Returns what to call one of Presenter.js's animations, or a library's own version of it. */
  private importAnimation({ imports, module }: Draft, name: string): string {
    for (const statement of module.ast.program.body) {
      if (
        statement.type === "ImportDeclaration" &&
        statement.source.value !== "presenter" &&
        statement.specifiers.some(({ local }) => local.name === name)
      ) {
        return name;
      }
    }
    return imports.add("presenter", name);
  }

  /** Returns a constant that a file uses for the options of most of its animations, like `ease`. */
  private findUsualOptions(module: SourceModule, slideCall: Located): string | null {
    const names: string[] = [];
    walk(module.ast.program, (node) => {
      if (node.type === "CallExpression" && getCalleeName(node.callee) === "Animate") {
        const options = node.arguments[OPTIONS_INDEXES["Animate"]!];
        if (options?.type === "Identifier" && this.isVisible(module, slideCall, options.name)) {
          names.push(options.name);
        }
      }
    });
    return getMostCommon(names);
  }

  private getMethods(module: SourceModule, declaration: Declaration | null): MethodSource[] {
    const id = declaration?.declarator.id as Located | undefined;
    return id === undefined ? [] : this.catalog.getAnimationMethods(module.file, id.start, id.end);
  }

  /**
   * Stops a component from starting with something that's going to be animated in, if it has an
   * option for that, like `showBarsAtStart` for `showBars`.
   */
  private removeStartOption(
    { module, output }: Draft,
    { declarator }: Declaration,
    methodName: string,
  ): void {
    const call = withoutTypes(declarator.init!);
    for (const argument of call.type === "CallExpression" ? call.arguments : []) {
      const props = withoutTypes(argument);
      if (props.type === "ObjectExpression") {
        const properties = props.properties as Located[];
        const property = properties.find(
          (candidate) =>
            candidate.type === "ObjectProperty" &&
            getName(candidate.key) === `${methodName}AtStart` &&
            getStaticValue(candidate.value) === true,
        );
        if (property !== undefined) {
          removeFromList(output, module.code, properties, [property]);
        }
      }
    }
  }

  // Objects

  /** Finds code that refers to an object, or returns null if it isn't in a variable. */
  private findObject(
    module: SourceModule,
    slideCall: Located,
    { calls, item }: ObjectReference,
  ): ObjectCode | null {
    for (const { result, site } of calls) {
      const found = this.modules.getCall(site);
      if (found?.module !== module) {
        continue;
      }
      const declarator = getAncestors(module, found.call).findLast(
        (node) => node.type === "VariableDeclarator",
      );
      const name = declarator?.id.type === "Identifier" ? declarator.id.name : null;
      const isValue = declarator?.init && withoutTypes(declarator.init) === found.call;
      const declaration = name === null ? null : this.findVisible(module, slideCall, name);
      if (isValue && declaration?.declarator === declarator && /^[\w$]*$/.test(result)) {
        return { text: result === "" ? name! : `${name}.${result}`, declaration };
      }
    }

    if (item === null) {
      return null;
    }
    const { element, module: itemModule } = this.slideCode.getItem(item);
    const isSpread = element.type === "SpreadElement";
    const value = withoutTypes(isSpread ? element.argument : element);
    const root = getRootIdentifier(value);
    if (itemModule !== module || root === null || !this.isVisible(module, slideCall, root.name)) {
      return null;
    }
    const text = module.code.slice(value.start, value.end);
    return {
      // Only TypeScript needs to be told that the item is there
      text: isSpread ? `${text}[${item.offset}]${/\.tsx?$/.test(module.file) ? "!" : ""}` : text,
      declaration: this.findVisible(module, slideCall, root.name),
    };
  }

  /** Puts an object that's created in a list into a variable, and returns its name. */
  private extractObject(
    { module, output }: Draft,
    slideCall: Located,
    { item }: ObjectReference,
  ): string {
    const found = item && this.slideCode.getItem(item);
    const value = found && withoutTypes(found.element);
    const statement = found && getStatement(module, found.element);
    if (
      !found ||
      value?.type !== "CallExpression" ||
      found.module !== module ||
      item?.count !== 1 ||
      // The variable has to be somewhere that the animation can use it
      !(getAncestors(module, slideCall) as Located[]).some((scope) =>
        ((scope as { body?: unknown }).body as Located[] | undefined)?.includes?.(statement!),
      )
    ) {
      throw new EditorError(
        "This is created as part of something else. Give it a name in the code to animate it.",
      );
    }
    const { element } = found;
    const { code } = module;
    // Moving the object out of a function would leave behind what it uses from there
    const scopes = getAncestors(module, statement!);
    const inner = getVariables(value).find((variable) => {
      const scope = findScope(module, variable, variable.name);
      return scope !== null && !scopes.includes(scope);
    });
    if (inner !== undefined) {
      throw new EditorError(
        `This uses “${inner.name}”, which only its function has. Give it a name in the code to animate it.`,
      );
    }
    const name = getUnusedName(module, getVariableName(getCalleeName(value.callee) ?? "object"));
    const position = getStatementStart(module, statement!);
    const indent = /[^\S\n]*$/.exec(code.slice(0, position))![0];
    output.appendLeft(element.start, name);
    output.prependRight(element.start, `const ${name} = `);
    output.appendLeft(element.end, `;\n\n${indent}`);
    output.move(element.start, element.end, position);
    return name;
  }

  /** Finds a variable that a slide's animations can use. */
  private findVisible(module: SourceModule, slideCall: Located, name: string): Declaration | null {
    const { end, start } = slideCall;
    return findDeclaration(module, { type: "Identifier", name, start, end } as Located);
  }

  private isVisible(module: SourceModule, slideCall: Located, name: string): boolean {
    return (
      this.findVisible(module, slideCall, name) !== null ||
      findBinding(this.modules, module, slideCall, name).type !== "unknown"
    );
  }

  private isNumber(module: SourceModule, node: Located): boolean {
    if (node.type !== "Identifier") {
      return typeof getStaticValue(node) === "number";
    }
    const binding = findBinding(this.modules, module, node, node.name);
    return (
      binding.type === "constant" &&
      binding.accesses.length === 0 &&
      typeof getStaticValue(binding.node) === "number"
    );
  }

  // Lists

  private findAnimation({ item }: BuildItem, part: ListItem | null): FoundListItem {
    const build = this.slideCode.getItem(item);
    if (part === null) {
      return build;
    }
    const found = this.slideCode.getItem(part);
    // A list that's in a function could be part of other builds too
    const isInBuild = found.module === build.module && withoutTypes(build.element) === found.list;
    if (!isInBuild) {
      throw new EditorError("This is created along with other animations, so edit it in the code.");
    }
    return found;
  }

  /** Removes an animation, along with its build if there's nothing else in it. */
  private remove({ module, output }: Draft, { item }: BuildItem, found: FoundListItem): void {
    const build = this.slideCode.getItem(item);
    const { element, elements } = found.elements.length > 1 ? found : build;
    removeFromList(output, module.code, elements, [element]);
  }

  private insert(
    draft: Draft,
    call: Located<CallExpression>,
    place: AnimationPlace,
    texts: string[],
  ): void {
    const { module, output } = draft;
    const { code } = module;
    const getItem = (item: ListItem) => {
      const found = this.slideCode.getItem(item);
      if (found.module !== module) {
        throw new EditorError("This build comes from a different file, so edit it in the code.");
      }
      return found;
    };

    if (place.type === "build") {
      const text =
        texts.length === 1
          ? texts[0]!.replace(/^((?:\s|\/\/[^\n]*\n|\/\*(?:[^*]|\*(?!\/))*\*\/)*)\.\.\./, "$1")
          : `[${texts.join(", ")}]`;
      if (place.after !== null) {
        insertAfterItem(output, code, getItem(place.after).element, [text]);
        return;
      }
      const { list } = this.slideCode.findList(module, call, "animations");
      const first = list?.elements[0] as Located | null | undefined;
      if (first) {
        insertBeforeItem(output, code, first, text);
      } else if (list !== null) {
        insertIntoList(output, code, [], [text], list.start + 1);
      } else {
        addSlideProperty(draft, call, `animations: [${text}]`);
      }
      return;
    }

    const { element } = getItem(place.build.item);
    const build = withoutTypes(element);
    if (element.type === "SpreadElement") {
      throw new EditorError("This build is created along with others, so edit it in the code.");
    }
    if (build.type === "ArrayExpression") {
      const after = place.after && this.slideCode.getItem(place.after);
      if (after?.list === build) {
        insertAfterItem(output, code, after.element, texts);
      } else {
        insertIntoList(output, code, build.elements as Located[], texts, build.start + 1);
      }
      return;
    }
    output.appendRight(element.start, place.build.isList ? "[..." : "[");
    output.appendLeft(element.end, `, ${texts.join(", ")}]`);
  }
}
