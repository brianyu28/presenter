import { Text } from "../../../objects/Text";
import { Size } from "../../../types/Size";
import { ChartInks } from "./ChartStyle";
import { ChartLayout } from "./layout";
import { Change, ChartModel } from "./model";
import { ChartProps, ChartValueInfo } from "./types";

/** Returns how one of a chart's properties is changing. */
export type GetChange = <K extends keyof ChartProps>(key: K) => Change<ChartProps[K]>;

/** Everything needed to draw a chart as it is now, partway through any changes. */
export interface ChartScene {
  readonly chart: ChartProps;
  readonly size: Size;
  readonly inks: ChartInks;
  readonly model: ChartModel;
  /** Where things go before and after the changes, and how far between them they are. */
  readonly layout: Change<ChartLayout>;
  /** How far the axes are between their ranges in each layout. */
  readonly rangeProgress: number;
  readonly get: GetChange;
  /** Returns how much a setting that's on or off is on. */
  readonly getAmount: <K extends keyof ChartProps>(
    key: K,
    isOn?: (value: ChartProps[K]) => boolean,
  ) => number;
  readonly measure: (text: Text) => Size;
  readonly writeValue: (value: number, info: ChartValueInfo) => string;
  /** Writes a value that's shown as a part of a whole, like a slice. */
  readonly writeShare: (value: number, info: ChartValueInfo) => string;
}
