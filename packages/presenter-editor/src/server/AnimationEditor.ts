import type { CallExpression, Node } from "@babel/types";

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
import { findBinding, getName } from "./bindings";
import { addProperties } from "./codeEdits";
import { getStartWithComments } from "./comments";
import { insertAfterItem, insertBeforeItem, insertIntoList, removeFromList } from "./listEdits";
import { getUnusedName, getVariableName } from "./names";
import { ANIMATION_OPTIONS_INDEXES, isPresenterCall, PRESENTER } from "./presenterApi";
import { findScope, getAncestors } from "./scopes";
import { ComponentCatalog, BehaviorSource, MethodSource } from "./ComponentCatalog";
import { Declaration, findDeclaration, getRootIdentifier } from "./declarations";
import { EditorError } from "./EditorError";
import { removeUnused } from "./removeUnused";
import {
  Draft,
  FoundListItem,
  getMostCommon,
  getStatement,
  getStatementStart,
  SlideCode,
} from "./SlideCode";
import { getCalleeName, SourceModule, SourceModules } from "./SourceModules";
import { setTextInterpolator } from "./textInterpolators";
import { getStaticValue } from "./traceProperties";

type Request<K extends keyof Api> = Parameters<Api[K]>[0];

const OPTIONS_INDEXES = ANIMATION_OPTIONS_INDEXES;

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
    const declaration = found?.declaration ?? null;
    return [
      ...this.getMethods(module, declaration).map(({ description, name }) => ({
        name,
        description,
        library: null,
      })),
      ...this.getBehaviors(module, declaration).map(({ description, library, name }) => ({
        name,
        description,
        library: library ?? "this presentation",
      })),
    ];
  }

  addAnimation({
    animation,
    changes,
    delay,
    place,
    slide,
  }: Request<"addAnimation">): Promise<HistoryState> {
    const { call, module } = this.slideCode.getCall(slide);
    const draft = this.slideCode.createDraft(module);
    const texts = this.createAnimations(
      draft,
      call,
      animation,
      place,
      delay === undefined ? undefined : Math.max(0, Math.round(delay)),
    );
    this.insert(draft, call, place, texts, true);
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

  removeAnimations({ animations, changes }: Request<"removeAnimations">): Promise<HistoryState> {
    const found = animations.map(({ build, part }) => {
      const animation = this.findAnimation(build, part);
      // A part that's the only thing in its build takes the build with it
      return animation.elements.length > 1 ? animation : this.slideCode.getItem(build.item);
    });
    const [first] = found;
    if (first === undefined) {
      throw new EditorError("There isn't anything to remove.");
    }
    if (found.some(({ module }) => module !== first.module)) {
      throw new EditorError("These animations are in different files, so edit them in the code.");
    }
    const draft = this.slideCode.createDraft(first.module);
    // Items that are removed from the same list need to be removed together, to keep its commas right
    const lists = new Map<Located[], Located[]>();
    for (const { element, elements } of found) {
      lists.set(elements, [...(lists.get(elements) ?? []), element]);
    }
    for (const [elements, removed] of lists) {
      removeFromList(draft.output, first.module.code, elements, removed);
    }
    removeUnused(
      draft.output,
      first.module,
      found.map(({ element }) => element),
      { areObjects: false },
    );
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

  setTextInterpolator({
    interpolator,
    site,
  }: Request<"setTextInterpolator">): Promise<HistoryState> {
    const { call, module } = this.slideCode.getCall(site);
    const draft = this.slideCode.createDraft(module);
    setTextInterpolator(draft, call, interpolator);
    return this.slideCode.apply(draft);
  }

  // Creating

  /**
   * Returns code for an animation, after adding anything that it needs, followed by code for any
   * others like it that go in later builds. A delay, if there is one, is only for the first, and
   * replaces any that the animation it's like has. Pauses and components' own animations don't
   * have delays, so they leave it out.
   */
  private createAnimations(
    draft: Draft,
    call: Located<CallExpression>,
    animation: NewAnimation,
    place: AnimationPlace,
    delay: number | undefined,
  ): string[] {
    const { module } = draft;
    if (animation.type === "Pause") {
      return [`${this.importAnimation(draft, "Pause")}(${Number(animation.duration)})`];
    }
    const object = this.findObject(module, call, animation.object);
    if (animation.type === "method") {
      const declaration = object?.declaration ?? null;
      const { name: variable } = declaration?.declarator.id as { name: string };
      const addImport = (name: string) => draft.imports.add(PRESENTER.package, name);
      const method = this.getMethods(module, declaration).find(
        ({ name }) => name === animation.name,
      );
      const behavior = this.getBehaviors(module, declaration).find(
        ({ name }) => name === animation.name,
      );
      let text: string;
      if (method !== undefined) {
        this.removeStartOption(draft, declaration!, method.name);
        text = `${variable}.${method.name}(${method.createArguments(addImport)})`;
      } else if (behavior !== undefined) {
        const { exportName, member, source } = behavior;
        const local = draft.imports.add(source, exportName);
        const rest = behavior.createArguments(addImport, delay);
        text = `${member === null ? local : `${local}.${member}`}(${variable}${rest && `, ${rest}`})`;
      } else {
        throw new EditorError("This animation isn't available any more.");
      }
      return [(method ?? behavior)!.isList && place.type === "part" ? `...${text}` : text];
    }

    const objectText = object?.text ?? this.extractObject(draft, call, animation.object);
    if (animation.type !== PRESENTER.animate) {
      const options = getOptionsCode({ text: "", properties: [] }, delay);
      return [`${this.importAnimation(draft, animation.type)}(${objectText}${options})`];
    }
    const { imports, isInstant = false, laterBuilds = [], properties } = animation;
    if (laterBuilds.length > 0 && place.type !== "build") {
      throw new EditorError("These animations each need a build of their own.");
    }
    const { callee, options } = this.findLikeCall(module, animation.like) ?? {
      callee: this.importAnimation(draft, isInstant ? "Update" : PRESENTER.animate),
      options: this.getNewOptions(draft, call, isInstant),
    };
    const firstOptions = getOptionsCode(options, delay);
    const laterOptions = getOptionsCode(options, undefined);
    return [properties, ...laterBuilds].map((buildProperties, index) => {
      const code = buildProperties
        .map(({ key, text }) => `${key}: ${draft.imports.addCode(imports, text)}`)
        .join(", ");
      return `${callee}(${objectText}, ${code === "" ? "{}" : `{ ${code} }`}${index === 0 ? firstOptions : laterOptions})`;
    });
  }

  /** Returns options for an animation that isn't like another one, in the file's usual way. */
  private getNewOptions(draft: Draft, call: Located, isInstant: boolean): OptionsCode {
    // Changes that happen at once don't need a duration or an easing
    if (isInstant) {
      return { text: "", properties: [] };
    }
    const usual = this.findUsualOptions(draft.module, call);
    if (usual !== null) {
      return { text: usual, properties: null };
    }
    const properties = [
      "duration: 1000",
      `easing: ${draft.imports.add(PRESENTER.package, "Easing")}.CUBIC`,
    ];
    return { text: `{ ${properties.join(", ")} }`, properties };
  }

  /**
   * Returns the function and options of a call to `Animate` or `Update` in a file, for another
   * animation to copy, or null if there isn't one.
   */
  private findLikeCall(
    module: SourceModule,
    site: string | undefined,
  ): { callee: string; options: OptionsCode } | null {
    const found = site === undefined ? null : this.modules.getCall(site);
    const name = found && getCalleeName(found.call.callee);
    if (found?.module !== module || (name !== PRESENTER.animate && name !== "Update")) {
      return null;
    }
    const { call } = found;
    const { code } = module;
    const callee = call.callee as Located;
    const options = call.arguments[OPTIONS_INDEXES[name] ?? Infinity] as Located | undefined;
    const getText = ({ end, start }: Located) => code.slice(start, end);
    return {
      callee: getText(callee),
      options: {
        text: options === undefined ? "" : getText(options),
        properties:
          options === undefined
            ? []
            : options.type === "ObjectExpression"
              ? (options.properties as Located<(typeof options.properties)[number]>[])
                  .filter((property) => !isDelay(property))
                  .map(getText)
              : null,
      },
    };
  }

  /** Returns what to call one of Presenter.js's animations, or a library's own version of it. */
  private importAnimation({ imports, module }: Draft, name: string): string {
    for (const statement of module.ast.program.body) {
      if (
        statement.type === "ImportDeclaration" &&
        statement.source.value !== PRESENTER.package &&
        statement.specifiers.some(({ local }) => local.name === name)
      ) {
        return name;
      }
    }
    return imports.add(PRESENTER.package, name);
  }

  /** Returns a constant that a file uses for the options of most of its animations, like `ease`. */
  private findUsualOptions(module: SourceModule, slideCall: Located): string | null {
    const names: string[] = [];
    walk(module.ast.program, (node) => {
      if (node.type === "CallExpression" && getCalleeName(node.callee) === PRESENTER.animate) {
        const options = node.arguments[OPTIONS_INDEXES[PRESENTER.animate]!];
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

  /** Returns the behaviors that the code in a module could give an object that's in a variable. */
  private getBehaviors(module: SourceModule, declaration: Declaration | null): BehaviorSource[] {
    const id = declaration?.declarator.id as Located | undefined;
    return id?.type !== "Identifier"
      ? []
      : this.catalog.getBehaviors(module.file, id.start, id.end);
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
      const isFromTemplate =
        !isPresenterCall(module, slideCall, PRESENTER.slide) &&
        (found === null ||
          found.module !== module ||
          found.element.end <= slideCall.start ||
          found.element.start >= slideCall.end);
      throw new EditorError(
        isFromTemplate
          ? `This comes from ${getCalleeName((slideCall as Located<CallExpression>).callee) ?? "a template"}, so it can only be animated in that code.`
          : "This is created as part of something else. Give it a name in the code to animate it.",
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
    return findDeclaration(module, slideCall, name);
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
    /** Whether each animation goes in a build of its own, if they go in new builds */
    isSeparate = false,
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
      const builds = isSeparate
        ? texts
        : [
            texts.length === 1
              ? texts[0]!.replace(/^((?:\s|\/\/[^\n]*\n|\/\*(?:[^*]|\*(?!\/))*\*\/)*)\.\.\./, "$1")
              : `[${texts.join(", ")}]`,
          ];
      if (place.after !== null) {
        insertAfterItem(output, code, getItem(place.after).element, builds);
        return;
      }
      const { list } = this.slideCode.findList(module, call, "animations");
      const first = list?.elements[0] as Located | null | undefined;
      if (first) {
        for (const build of builds) {
          insertBeforeItem(output, code, first, build);
        }
      } else if (list !== null) {
        if (builds.length > 1) {
          output.appendLeft(list.start + 1, getLines(code, list.start, builds));
        } else {
          insertIntoList(output, code, [], builds, list.start + 1);
        }
      } else {
        const props = this.slideCode.getSlideProps(module, call);
        const lastProperty = props?.properties.at(-1) as Located | undefined;
        const list =
          builds.length > 1 && lastProperty !== undefined
            ? `[${getLines(code, lastProperty.start, builds)}]`
            : `[${builds.join(", ")}]`;
        this.slideCode.addSlideProperty(draft, call, `animations: ${list}`);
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

/** Returns items for an empty list, each on a line of its own inside the line at a position. */
function getLines(code: string, position: number, items: string[]): string {
  const lineStart = code.lastIndexOf("\n", position) + 1;
  const indent = /^[ \t]*/.exec(code.slice(lineStart))![0];
  return `${items.map((item) => `\n${indent}  ${item},`).join("")}\n${indent}`;
}

/** Code for an animation's options, which is empty if there aren't any. */
interface OptionsCode {
  readonly text: string;
  /** Code for each property besides a delay, or null if the options aren't written as an object */
  readonly properties: string[] | null;
}

/**
 * Returns code for an animation's options, which starts with a comma if there are any. A delay, if
 * there is one, replaces any that they have, and a delay of zero removes it.
 */
function getOptionsCode({ properties, text }: OptionsCode, delay: number | undefined): string {
  if (delay === undefined || (properties === null && delay === 0)) {
    return text === "" ? "" : `, ${text}`;
  }
  const delayCode = delay === 0 ? [] : [`delay: ${delay}`];
  // A constant, like `ease`, or a duration on its own
  const others = properties ?? [/^[\d.]+$/.test(text) ? `duration: ${text}` : `...${text}`];
  const all = [...others, ...delayCode];
  return all.length === 0 ? "" : `, { ${all.join(", ")} }`;
}

/** Whether part of an object is its `delay` property. */
function isDelay(property: Node): boolean {
  if (property.type !== "ObjectProperty" || property.computed) {
    return false;
  }
  const { key } = property;
  return (
    (key.type === "Identifier" && key.name === "delay") ||
    (key.type === "StringLiteral" && key.value === "delay")
  );
}
