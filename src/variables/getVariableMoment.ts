import { resolveLiveProps } from "../live/values/resolveLiveValues";
import { AnimationType } from "../types/AnimationType";
import type { Interpolator } from "../types/Interpolator";
import type { Presentation } from "../types/Presentation";
import { getAnimationSchedule, ScheduledAnimation } from "../utils/animate/getAnimationSchedule";
import { getAnimationProportion } from "../utils/animate/updateObjectStateWithAnimation";
import { interpolateColor } from "../utils/interpolate/interpolateColor";
import { interpolateNumber } from "../utils/interpolate/interpolateNumber";
import { isVariable } from "./Variable";
import { AnyVariable, VariableChange, VariableMoment, variableStore } from "./variableStore";

/** A moment in a presentation, whose slides and builds count from 0. */
export interface PresentationMoment {
  readonly slideIndex: number;
  readonly buildIndex: number;
  /** How far into the build it is, in milliseconds, or `null` once it has finished. */
  readonly buildTime?: number | null;
}

/** The values that are set by hand while presenting, which exports don't have. */
export interface HandSetValues {
  /** Gives variables the values that were set while builds had changed them as many times. */
  applyValues(moment: MomentBuilder, variables?: Iterable<AnyVariable>): void;
  /** Shows how far any changes that are still under way have gone. */
  applyChanges(moment: MomentBuilder): void;
}

/** A build that changes variables. */
interface VariableBuild {
  readonly slideIndex: number;
  readonly buildIndex: number;
  readonly schedule: readonly ScheduledAnimation[];
  readonly variables: ReadonlySet<AnyVariable>;
}

const buildsBySlides = new WeakMap<Presentation["slides"], readonly VariableBuild[]>();

/** Returns the builds in a presentation that change variables, in order. */
export function getVariableBuilds(slides: Presentation["slides"]): readonly VariableBuild[] {
  let builds = buildsBySlides.get(slides);
  if (builds === undefined) {
    builds = slides.flatMap(({ animations }, slideIndex) =>
      animations.flatMap((animation, index) => {
        const schedule = getAnimationSchedule(animation).filter((timing) =>
          isVariable(timing.animation.object),
        );
        const variables = new Set(schedule.map((timing) => timing.animation.object as never));
        return variables.size > 0
          ? [{ slideIndex, buildIndex: index + 1, schedule, variables }]
          : [];
      }),
    );
    buildsBySlides.set(slides, builds);
  }
  return builds;
}

/** Works out what variables are, by applying the builds and the changes by hand before a moment. */
export class MomentBuilder implements VariableMoment {
  readonly values = new Map<AnyVariable, unknown>();
  readonly changes = new Map<AnyVariable, VariableChange>();
  private readonly counts = new Map<AnyVariable, number>();

  getValue(variable: AnyVariable): unknown {
    return this.values.has(variable)
      ? this.values.get(variable)
      : variableStore.initialValues.get(variable);
  }

  /** Returns what a variable is, or what it's changing to. */
  getSettledValue(variable: AnyVariable): unknown {
    const change = this.changes.get(variable);
    return change === undefined ? this.getValue(variable) : change.to;
  }

  /** Returns how many builds have changed a variable. */
  getCount(variable: AnyVariable): number {
    return this.counts.get(variable) ?? 0;
  }

  /** Changes a variable, or shows it partway through a change. */
  change(
    variable: AnyVariable,
    to: unknown,
    proportion: number = 1,
    {
      from = this.getValue(variable),
      before = from,
      interpolators,
    }: {
      readonly from?: unknown;
      readonly before?: unknown;
      readonly interpolators?: readonly Interpolator<any>[] | null;
    } = {},
  ): void {
    if (proportion === 1) {
      this.values.set(variable, to);
      this.changes.delete(variable);
      return;
    }
    const interpolator = [...(interpolators ?? []), interpolateNumber, interpolateColor].find(
      ({ check }) => check(from, "value") && check(to, "value"),
    );
    const isBlended = interpolator !== undefined;
    this.values.set(
      variable,
      isBlended ? interpolator.interpolate(from, to, proportion, "value") : to,
    );
    this.changes.set(variable, { before, from, to, proportion, isBlended });
  }

  /** Applies a build, or as much of it as has happened by a time. */
  applyBuild({ schedule, variables }: VariableBuild, buildTime: number | null): void {
    // What it changes variables to can depend on what they were before it
    const targets = variableStore.during({ values: new Map(this.values), changes: new Map() }, () =>
      schedule.map(({ animation }) => (resolveLiveProps(animation.props) as Props).value),
    );
    schedule.forEach(({ animation, changeTime }, index) => {
      const time = buildTime === null ? Infinity : buildTime - changeTime;
      if (time < 0) {
        return;
      }
      const variable = animation.object as unknown as AnyVariable;
      if (animation.type === AnimationType.UPDATE) {
        this.change(variable, targets[index]);
      } else {
        const proportion = animation.easing(getAnimationProportion(time, animation.duration));
        this.change(variable, targets[index], proportion, animation);
      }
    });
    if (buildTime === null) {
      variables.forEach((variable) => this.counts.set(variable, this.getCount(variable) + 1));
    }
  }
}

type Props = { readonly value?: unknown };

/** Returns what every variable is at a moment, with any values set by hand by then. */
export function getVariableMoment(
  { slides }: Pick<Presentation, "slides">,
  { slideIndex, buildIndex, buildTime = null }: PresentationMoment,
  handSetValues?: HandSetValues,
): MomentBuilder {
  const moment = new MomentBuilder();
  handSetValues?.applyValues(moment);
  let playing: VariableBuild | undefined;
  for (const build of getVariableBuilds(slides)) {
    const isOnSlide = build.slideIndex === slideIndex;
    if (build.slideIndex > slideIndex || (isOnSlide && build.buildIndex > buildIndex)) {
      break;
    }
    if (isOnSlide && build.buildIndex === buildIndex && buildTime !== null) {
      playing = build;
    } else {
      moment.applyBuild(build, null);
      handSetValues?.applyValues(moment, build.variables);
    }
  }
  handSetValues?.applyChanges(moment);
  if (playing !== undefined) {
    moment.applyBuild(playing, buildTime);
  }
  return moment;
}

/** Calls a function that reads variables, with what they are at a moment in a presentation. */
export function atMoment<T>(
  presentation: Pick<Presentation, "slides">,
  moment: PresentationMoment,
  read: () => T,
  handSetValues?: HandSetValues,
): T {
  return variableStore.initialValues.size === 0
    ? read()
    : variableStore.during(getVariableMoment(presentation, moment, handSetValues), read);
}
