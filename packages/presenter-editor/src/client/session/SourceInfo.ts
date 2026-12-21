import type { Presentation, Slide, SlideObject } from "presenter";

import {
  ComponentCall,
  ListItem,
  ObjectReference,
  PropertyTrace,
  SiteId,
  SiteInfo,
} from "../../shared/protocol";
import { api } from "../api";
import type { Editor } from "../editor";
import {
  getContentHolder,
  getNewPropertySource,
  getPropertySource,
  PropertySource,
} from "../edits/planEdit";
import { areEqual } from "../values";
import { getHolder, getLabel, Holder } from "./objects";
import type { SelectedObject } from "./Selection";

/** Where a change to a property goes. */
interface PropertyTarget {
  readonly holder: Holder;
  readonly currentValue: unknown;
  /** Whether it's an animation that doesn't change the property yet */
  readonly isNew: boolean;
}

/** What's known about the code that made what's on the slide. */
export class SourceInfo {
  readonly infos = new Map<SiteId, SiteInfo>();
  /** How objects and animations get each of their properties */
  readonly traces = new WeakMap<object, Record<string, PropertyTrace>>();
  /** Whether edits can change libraries */
  isEditingSharedCode = false;

  /** Answers from the server about the code, which stay the same until the next reload */
  private readonly answers = new WeakMap<object, Map<string, Promise<unknown>>>();

  constructor(private readonly editor: Editor) {}

  /** Asks the server about the code once for each time the presentation loads. */
  private ask<T>(key: string, request: () => Promise<T>): Promise<T> {
    const { session } = this.editor;
    if (session === null) {
      return request();
    }
    const answers = this.answers.get(session) ?? new Map<string, Promise<unknown>>();
    this.answers.set(session, answers);
    let answer = answers.get(key) as Promise<T> | undefined;
    if (answer === undefined) {
      answer = request();
      answers.set(key, answer);
      // Something that went wrong could work if it's tried again
      answer.catch(() => answers.delete(key));
    }
    return answer;
  }

  /** Returns the name of the variable that some code is kept in, if it has one. */
  getItemName(item: ListItem): Promise<string | null> {
    return this.ask(
      `name ${item.list} ${item.index}`,
      async () => (await api.getItemName(item)).name,
    );
  }

  /** Returns an object with any changes that animations have made to it so far. */
  getCurrentObject(object: SlideObject): SlideObject {
    return this.getCurrentState(object) as unknown as SlideObject;
  }

  /** Returns the values of an object that changes to it start from, which is how it starts if that's what's changing. */
  getEditedState(object: SlideObject): Record<string, unknown> {
    return this.isChangingStart(object) ? { ...object } : this.getCurrentState(object);
  }

  private isChangingStart(object: SlideObject): boolean {
    return this.editor.build.isChangingStart && object === this.editor.selection.main?.object;
  }

  getCurrentState(object: SlideObject): Record<string, unknown> {
    const { position, slide } = this.editor;
    const entries = Object.keys(object).map((key) => [
      key,
      getHolder(slide!, position.buildIndex, object, key).props[key],
    ]);
    return Object.fromEntries(entries);
  }

  /** Returns only the properties of an object that animations have changed so far. */
  getAnimatedValues(object: SlideObject): Record<string, unknown> {
    const original = object as unknown as Record<string, unknown>;
    const entries = Object.entries(this.getCurrentState(object));
    return Object.fromEntries(entries.filter(([key, value]) => !areEqual(value, original[key])));
  }

  /** Loads everything that's needed to change objects. */
  async loadSources(objects: SlideObject[]): Promise<void> {
    await this.loadInfos(...objects);
    await Promise.all(objects.map((object) => this.loadTraces(object)));
  }

  /**
   * Returns the calls in the presentation's own code that create a slide, or the presentation
   * itself, innermost first.
   */
  async loadSlideCalls(slide: Slide | Presentation): Promise<SiteInfo[]> {
    const frames = this.editor.session?.runtime.framesByObject.get(slide) ?? [];
    const sites = frames.filter(({ result }) => result === "").map(({ site }) => site);
    const newSites = sites.filter((site) => !this.infos.has(site));
    if (newSites.length > 0) {
      for (const [site, info] of await api.inspect(newSites)) {
        this.infos.set(site, info);
      }
    }
    return sites
      .flatMap((site) => this.infos.get(site) ?? [])
      .filter(({ library }) => library === null);
  }

  /**
   * Returns the call that a slide's own objects and animations go in. That's where a template is
   * used, rather than in the template, if the template makes other slides too.
   */
  async loadSlideTarget(slide: Slide): Promise<SiteInfo | undefined> {
    const calls = await this.loadSlideCalls(slide);
    if (calls.length < 2) {
      return calls[0];
    }
    const { callCounts } = this.editor.session!.runtime;
    const sites = calls.map(({ id }) => ({ site: id, count: callCounts.get(id) ?? 1 }));
    const { site } = await this.ask(`target ${calls.map(({ id }) => id).join(" ")}`, () =>
      api.findSlideCall({ calls: sites }),
    );
    return calls.find(({ id }) => id === site) ?? calls[0];
  }

  getReference(selection: SelectedObject): ObjectReference {
    const { object, parents } = selection;
    const { callCounts, framesByObject } = this.editor.session!.runtime;
    const found = this.editor.selection.findItem(selection);
    const calls = (framesByObject.get(object) ?? []).flatMap(({ result, site }) =>
      result !== null && callCounts.get(site) === 1 ? [{ site, result }] : [],
    );
    const offset =
      this.editor.selection.getSiblings(parents).indexOf(object) - (found?.startIndex ?? 0);
    const item = found?.listCount === 1 ? { ...found.item, offset, count: found.count } : null;
    return { calls, item };
  }

  /** Loads information about the calls that objects and their animations came from. */
  async loadInfos(...objects: SlideObject[]): Promise<void> {
    const session = this.editor.session;
    const slide = this.editor.slide;
    if (session === null || slide === null) {
      return;
    }
    const animated = slide.animations
      .flat()
      .flatMap((animation) => ("object" in animation ? [animation.object] : []));
    const sites = [...objects, ...animated, ...slide.animations.flat()]
      .flatMap((source) => session.runtime.framesByObject.get(source) ?? [])
      .map(({ site }) => site)
      .filter((site) => !this.infos.has(site));
    if (sites.length > 0) {
      for (const [site, info] of await api.inspect([...new Set(sites)])) {
        this.infos.set(site, info);
      }
    }
  }

  /** Loads how an object and its animations get their properties. */
  async loadTraces(object: SlideObject): Promise<void> {
    const session = this.editor.session;
    const slide = this.editor.slide;
    if (session === null || slide === null) {
      return;
    }
    const animations = slide.animations
      .flat()
      .flatMap((animation) =>
        "object" in animation && animation.object === object
          ? [{ source: animation, keys: Object.keys({ ...object, ...animation.props }) }]
          : [],
      );
    const sources = [{ source: object, keys: Object.keys(object) }, ...animations].filter(
      ({ source }) => !this.traces.has(source),
    );
    if (sources.length > 0) {
      const traces = await api.trace(
        sources.map(({ keys, source }) => ({
          frames: session.runtime.framesByObject.get(source) ?? [],
          keys,
        })),
      );
      sources.forEach(({ source }, index) => this.traces.set(source, traces[index]!));
    }
  }

  /** Whether an object's text can be changed, which has to be where its code already has it. */
  canChangeText(object: SlideObject): boolean {
    const { choice, text } = this.getSource(object, "text");
    return choice !== null && text !== null;
  }

  /**
   * Returns what to change to give an object's property a new value. That's whatever gives it the
   * value that it has now, unless part of the current build that could change it is selected.
   */
  getTarget(object: SlideObject, key: string): PropertyTarget {
    if (this.isChangingStart(object)) {
      const props = object as unknown as Record<string, unknown>;
      return {
        holder: { source: object, props, isAnimation: false },
        currentValue: props[key],
        isNew: false,
      };
    }
    const holder = getHolder(this.editor.slide!, this.editor.position.buildIndex, object, key);
    const currentValue = holder.props[key];
    const animation =
      object === this.editor.selection.main?.object ? this.editor.build.changedAnimation : null;
    const isInBuild = (this.editor.build.parts as unknown[]).includes(holder.source);
    // What text says is part of the object, rather than something for a build to change
    return animation === null || isInBuild || key === "text"
      ? { holder, currentValue, isNew: false }
      : {
          holder: { source: animation, props: animation.props, isAnimation: true },
          currentValue,
          isNew: true,
        };
  }

  getSource(object: SlideObject, key: string): PropertySource {
    const { holder, isNew } = this.getTarget(object, key);
    const traces = this.traces.get(holder.source);
    const trace = traces?.[key];
    if (isNew) {
      return getNewPropertySource(this.editor.session!.runtime, trace);
    }
    return getPropertySource(
      this.editor.session!.runtime,
      trace,
      getContentHolder(holder, key, traces),
      key,
      this.isEditingSharedCode,
    );
  }

  /** Whether a text object's number is its first argument, like `Text(85)`, where its text is too. */
  isValueContent(object: SlideObject): boolean {
    return this.traces.get(object)?.["value"]?.isContent === true;
  }

  /** Returns the calls to show as where an object or animation comes from. */
  getLocations(source: object): SiteInfo[] {
    const frames = this.editor.session?.runtime.framesByObject.get(source) ?? [];
    return frames.flatMap(({ site }) => this.infos.get(site) ?? []);
  }

  /** Returns the code to show for an object, which is wherever it's specific to this object. */
  getLocation(object: SlideObject): SiteInfo | undefined {
    const { callCounts } = this.editor.session!.runtime;
    const locations = this.getLocations(object);
    const ownLocations = locations.filter(({ library }) => library === null);
    return (
      ownLocations.find(({ id }) => callCounts.get(id) === 1) ?? ownLocations[0] ?? locations[0]
    );
  }

  /** Returns the calls in the presentation's own code that could be for a component. */
  getComponentLocations(object: SlideObject): SiteInfo[] {
    const frames = this.editor.session?.runtime.framesByObject.get(object) ?? [];
    return frames
      .filter(({ result }) => result !== null)
      .flatMap(({ site }) => this.infos.get(site) ?? [])
      .filter(({ library }) => library === null);
  }

  async loadComponentCalls(locations: SiteInfo[]): Promise<ComponentCall[]> {
    if (locations.length === 0) {
      return [];
    }
    try {
      const sites = locations.map(({ id }) => id);
      return await this.ask(`calls ${sites.join()}`, () => api.getComponentCalls(sites));
    } catch (error) {
      // Everything else about the object can still be changed
      console.warn(error);
      return [];
    }
  }

  /** Returns an object's label, named after the component that it came from if there is one. */
  /** Returns the name of the variable that an object, or the component it's for, is kept in. */
  getVariableName(object: SlideObject): string | null {
    const frames = this.editor.session?.runtime.framesByObject.get(object) ?? [];
    const frame = frames.findLast(({ result, site }) => result !== null && this.infos.has(site));
    // Other parts of a component aren't what its variable is for
    const isWhole = frame?.result === "" || frame?.result === "group";
    return (isWhole && this.infos.get(frame.site)?.variable) || null;
  }

  getLabel(object: SlideObject): string {
    const frames = this.editor.session?.runtime.framesByObject.get(object) ?? [];
    const frame = frames.findLast(({ result, site }) => result !== null && this.infos.has(site));
    const component = frame && this.infos.get(frame.site)?.callee.split(".").at(-1);
    // A component's main object is usually a group, so other parts need their own names
    const part = frame?.result && frame.result !== "group" ? ` ${frame.result}` : "";
    const name = component && component + part;
    return getLabel(this.getCurrentObject(object), name);
  }
}
