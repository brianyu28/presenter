import { ComputedObject, ComputedObjectContext, defineObject } from "../computed/defineObject";
import { Alignment } from "../types/Alignment";
import { Anchor, DEFAULT_ANCHOR } from "../types/Anchor";
import { Color, DEFAULT_COLOR } from "../types/Color";
import { FontWeight } from "../types/FontWeight";
import { Position } from "../types/Position";
import { Size } from "../types/Size";
import { SlideObject } from "../types/SlideObject";
import { getBoundingBox } from "../utils/layout/getBoundingBox";
import { createPath, getInks } from "../utils/objects/chart/ChartStyle";
import { clampUnit, getReadableColor, lerp, mergeKeys } from "../utils/objects/chart/math";
import { getBoxPath } from "../utils/objects/chart/shapes";
import { describeTable } from "../utils/objects/table/describeTable";
import {
  createCellText,
  getDecimalsBetween,
  getPadding,
  getTableLayout,
  isObjectCell,
  LaidOutColumn,
  LaidOutRow,
  TableLayout,
  TableSpan,
} from "../utils/objects/table/tableLayout";
import { TableCell, TableProps } from "../utils/objects/table/types";
import { Group } from "./Group";
import { Line } from "./Line";
import { Rectangle } from "./Rectangle";
import { Text } from "./Text";

export type Table = ComputedObject<TableProps>;

/**
 * A table of text, numbers and other objects. For example,
 * `Table({ columns: ["Fruit", "Sold"], rows: [["Apples", 120], ["Pears", 85]] })`.
 *
 * Any property can be animated. Animating `rowsShown` from 0 to `null` reveals the rows. When
 * `rows` change, each row moves to its new place, matched up by its first cell, and its numbers
 * count to their new values.
 */
export const Table = /* @__PURE__ */ defineObject<TableProps>({
  type: "Table",
  defaults: {
    columns: null,
    rows: [],
    rowsShown: null,
    columnsShown: null,
    highlight: null,
    highlightColor: Color(37, 125, 224, 0.2),

    color: DEFAULT_COLOR,
    mutedColor: null,
    gridColor: null,
    backgroundColor: null,
    headerColor: null,
    headerBackgroundColor: null,
    stripeColor: null,

    fontFamily: "sans-serif",
    fontSize: 80,
    headerFontSize: null,
    headerFontWeight: FontWeight.BOLD,
    paddingX: null,
    paddingY: null,
    showRowLines: true,
    showColumnLines: false,
    lineWidth: null,
    headerLineWidth: null,
    borderWidth: 0,
    cornerRadius: 0,

    x: 0,
    y: 0,
    width: null,
    anchor: DEFAULT_ANCHOR,
  },
  draw: drawTable,
  describe: describeTable,
});

type Context = ComputedObjectContext<TableProps>;

/** Properties that change where things go in a table. */
const LAYOUT_KEYS = [
  "columns",
  "rows",
  "fontFamily",
  "fontSize",
  "headerFontSize",
  "headerFontWeight",
  "paddingX",
  "paddingY",
  "width",
] as const;

function drawTable(table: TableProps, ctx: Context): SlideObject[] {
  const get = <K extends keyof TableProps>(key: K) =>
    ctx.transition(key) ?? { from: table[key], to: table[key], progress: 1 };
  const getSide = (side: "from" | "to") => {
    const props: Record<string, unknown> = { ...table };
    for (const key of LAYOUT_KEYS) {
      props[key] = get(key)[side];
    }
    return getLayout(props as unknown as TableProps, ctx);
  };
  const changes = LAYOUT_KEYS.map(get).filter(({ from, to }) => from !== to);
  const progress = changes.length === 0 ? 1 : Math.max(...changes.map((change) => change.progress));
  const to = getSide("to");
  const from = changes.length === 0 ? to : getSide("from");

  const size = Size({
    width: lerp(from.width, to.width, progress),
    height: lerp(from.height, to.height, progress),
  });
  if (size.width <= 0 || size.height <= 0) {
    return [];
  }
  const inks = getInks({ ...table, axisColor: null });
  const headerHeight = lerp(from.headerHeight, to.headerHeight, progress);
  const getLineWidth = (key: "lineWidth" | "headerLineWidth", automatic: number) => {
    const change = get(key);
    return lerp(change.from ?? automatic, change.to ?? automatic, change.progress);
  };
  const lineWidth = getLineWidth("lineWidth", table.fontSize * 0.035);
  const headerLineWidth = getLineWidth("headerLineWidth", lineWidth * 1.5);
  const { cornerRadius } = table;

  const columns = matchSpans(from.columns, to.columns, progress);
  const rows = matchSpans(from.rows, to.rows, progress);
  const getShown = (key: "rowsShown" | "columnsShown", count: number) => {
    const change = get(key);
    return change.from === null && change.to === null
      ? Infinity
      : lerp(change.from ?? count, change.to ?? count, change.progress);
  };
  const rowsShown = getShown("rowsShown", Math.max(from.rows.length, to.rows.length));
  const columnsShown = getShown("columnsShown", Math.max(from.columns.length, to.columns.length));
  // Those that are being added or removed are only seen while the others are mostly out of the way
  const getRowOpacity = ({ index, presence }: MatchedSpan<LaidOutRow>) =>
    clampUnit(2 * presence - 1) * clampUnit(rowsShown - index);
  const getColumnOpacity = ({ index, presence }: MatchedSpan<LaidOutColumn>) =>
    clampUnit(2 * presence - 1) * clampUnit(columnsShown - index);

  /** Fills part of the table, with round corners where it's at a corner of the table. */
  const fill = (
    left: number,
    top: number,
    right: number,
    bottom: number,
    fillColor: Color,
    opacity: number,
  ): SlideObject[] => {
    if (opacity <= 0.001 || right - left <= 0 || bottom - top <= 0) {
      return [];
    }
    if (cornerRadius <= 0) {
      return [
        Rectangle({
          x: left,
          y: top,
          width: right - left,
          height: bottom - top,
          fillColor,
          opacity,
        }),
      ];
    }
    const [isLeft, isTop] = [left < 1, top < 1];
    const [isRight, isBottom] = [right > size.width - 1, bottom > size.height - 1];
    return [
      createPath(
        size,
        getBoxPath(left, top, right, bottom, {
          topLeft: isLeft && isTop ? cornerRadius : 0,
          topRight: isRight && isTop ? cornerRadius : 0,
          bottomRight: isRight && isBottom ? cornerRadius : 0,
          bottomLeft: isLeft && isBottom ? cornerRadius : 0,
        }),
        { fillColor, opacity },
      ),
    ];
  };

  const objects: SlideObject[] = [];
  if (table.backgroundColor !== null) {
    objects.push(...fill(0, 0, size.width, size.height, table.backgroundColor, 1));
  }

  // Stripes and lines stay where they are while rows move over them
  const slots = blendSlots(from.rows, to.rows, progress, size.height);
  if (table.stripeColor !== null) {
    for (const [i, { start, size: height, presence }] of slots.entries()) {
      if (i % 2 === 1) {
        objects.push(...fill(0, start, size.width, start + height, table.stripeColor, presence));
      }
    }
  }
  for (const row of rows) {
    const color = (row.to ?? row.from)!.backgroundColor;
    if (color !== null) {
      const bottom = row.start + row.size;
      objects.push(...fill(0, row.start, size.width, bottom, color, getRowOpacity(row)));
    }
  }
  if (headerHeight > 0 && table.headerBackgroundColor !== null) {
    objects.push(...fill(0, 0, size.width, headerHeight, table.headerBackgroundColor, 1));
  }

  drawHighlight();
  drawLines();
  for (const column of columns) {
    drawHeader(column);
    for (const row of rows) {
      drawCell(row, column);
    }
  }
  if (table.borderWidth > 0) {
    objects.push(
      Rectangle({
        ...size,
        cornerRadius,
        fillColor: Color.TRANSPARENT,
        strokeColor: inks.grid,
        strokeWidth: table.borderWidth,
      }),
    );
  }

  const { origin } = getBoundingBox(Position({ x: table.x, y: table.y }), table.anchor, size);
  return [Group(objects, { x: origin.x, y: origin.y, ...size })];

  function drawHighlight(): void {
    const change = get("highlight");
    if (change.from === null && change.to === null) {
      return;
    }
    const tests = [change.from, change.to].map((highlight) =>
      getHighlightTest(highlight, rows, columns),
    ) as [HighlightTest, HighlightTest];
    const drawSpan = (
      start: number,
      height: number,
      opacity: number,
      getAmount: (test: HighlightTest, column: MatchedSpan<LaidOutColumn>) => boolean,
    ) => {
      // Cells next to each other are marked together, so that no seams show between them
      const runs: { left: number; right: number; amount: number }[] = [];
      for (const column of columns) {
        const [before, after] = tests.map((test) => (getAmount(test, column) ? 1 : 0)) as [
          number,
          number,
        ];
        const amount =
          lerp(before, after, change.progress) * clampUnit(columnsShown - column.index);
        const run = runs.at(-1);
        const right = column.start + column.size;
        if (run !== undefined && Math.abs(run.amount - amount) < 1e-6) {
          run.right = right;
        } else {
          runs.push({ left: column.start, right, amount });
        }
      }
      for (const { left, right, amount } of runs) {
        const strength = amount * opacity;
        objects.push(...fill(left, start, right, start + height, table.highlightColor, strength));
      }
    };
    for (const row of rows) {
      drawSpan(row.start, row.size, getRowOpacity(row), (test, column) =>
        test(row.key, column.key),
      );
    }
    drawSpan(0, headerHeight, 1, (test, column) => test(null, column.key));
  }

  function drawLines(): void {
    const drawLine = (y: number, color: Color, width: number, opacity: number) =>
      objects.push(
        Line({ startX: 0, startY: y, endX: size.width, endY: y, color, width, opacity }),
      );
    if (table.showRowLines) {
      for (const [i, { start, size: height, presence }] of slots.entries()) {
        // A border is already the line under the last row
        if (table.borderWidth <= 0 || i < slots.length - 1) {
          drawLine(start + height, inks.grid, lineWidth, presence);
        }
      }
    }
    if (headerHeight > 0 && table.headerBackgroundColor === null) {
      drawLine(headerHeight, inks.muted, headerLineWidth, 1);
    }
    if (table.showColumnLines) {
      for (const { start, index, presence } of columns) {
        if (index > 0) {
          objects.push(
            Line({
              startX: start,
              startY: table.showColumnLines === "body" ? headerHeight : 0,
              endX: start,
              endY: size.height,
              color: inks.grid,
              width: lineWidth,
              opacity: presence,
            }),
          );
        }
      }
    }
  }

  function drawHeader(column: MatchedSpan<LaidOutColumn>): void {
    if (headerHeight <= 0) {
      return;
    }
    const { title, alignment } = (column.to ?? column.from)!;
    const color =
      table.headerColor ??
      (table.headerBackgroundColor === null
        ? inks.muted
        : getReadableColor(table.headerBackgroundColor));
    const opacity =
      getColumnOpacity(column) *
      lerp(from.headerHeight > 0 ? 1 : 0, to.headerHeight > 0 ? 1 : 0, progress);
    drawText(
      title,
      column,
      (column.to ?? column.from)!.size,
      alignment,
      headerHeight / 2,
      opacity,
      {
        color,
        fontSize: lerp(from.headerFontSize, to.headerFontSize, progress),
        fontWeight: table.headerFontWeight,
      },
    );
  }

  function drawText(
    text: string,
    column: TableSpan,
    /** The column's width when it isn't changing, so that text doesn't wrap partway to it. */
    restingWidth: number,
    alignment: Alignment,
    y: number,
    opacity: number,
    style: Partial<Text>,
  ): void {
    if (opacity <= 0.001 || text === "") {
      return;
    }
    const padding = getPadding(table);
    const width = Math.max(1, column.size - 2 * padding.x);
    const label = createCellText(table, text, { ...style, alignment });
    // Only text that needs to wrap is given a width, so that exports keep the rest on one line
    const textWidth = Math.max(1, restingWidth - 2 * padding.x);
    const isWrapped = text.includes(" ") && ctx.measureText(label).width > textWidth + 0.5;
    const [fraction, anchor] = ANCHORS[alignment];
    const placed: Text = {
      ...label,
      x: column.start + padding.x + width * fraction,
      y,
      anchor,
      opacity,
      width: isWrapped ? textWidth : null,
    };
    objects.push(placed);
  }

  function drawCell(row: MatchedSpan<LaidOutRow>, column: MatchedSpan<LaidOutColumn>): void {
    const opacity = getRowOpacity(row) * getColumnOpacity(column);
    if (opacity <= 0.001) {
      return;
    }
    const before = row.from?.cells[column.fromIndex] ?? null;
    const after = row.to?.cells[column.toIndex] ?? null;
    const place = (
      cell: TableCell,
      amount: number,
      restingWidth: number,
      decimals: number | null = null,
    ) => {
      const { alignment, write } = (column.to ?? column.from)!;
      const y = row.start + row.size / 2;
      if (isObjectCell(cell)) {
        placeObject(cell, column, alignment, y, amount * opacity);
      } else if (cell !== null) {
        drawText(
          typeof cell === "string" ? cell : write(cell, decimals),
          column,
          restingWidth,
          alignment,
          y,
          amount * opacity,
          { color: getRowColor((row.to ?? row.from)!) },
        );
      }
    };

    const [fromWidth, toWidth] = [column.from ?? column.to!, column.to ?? column.from!].map(
      ({ size: width }) => width,
    ) as [number, number];
    // Cells of rows and columns on only one side of a change come and go with them
    const isBefore = row.from !== undefined && column.from !== undefined;
    const isAfter = row.to !== undefined && column.to !== undefined;
    if (!isBefore || !isAfter || before === after || progress >= 1) {
      place(isAfter ? after : before, 1, isAfter ? toWidth : fromWidth);
    } else if (typeof before === "number" && typeof after === "number") {
      place(lerp(before, after, progress), 1, toWidth, getDecimalsBetween(before, after));
    } else {
      place(before, clampUnit(1 - 2 * progress), fromWidth);
      place(after, clampUnit(2 * progress - 1), toWidth);
    }
  }

  function getRowColor({ color, backgroundColor }: LaidOutRow): Color {
    if (color !== null || backgroundColor === null || backgroundColor.alpha < 0.5) {
      return color ?? inks.text;
    }
    // The table's own color is kept if it's light on dark, or dark on light
    const isTextLight = getReadableColor(inks.text) !== Color.WHITE;
    const readable = getReadableColor(backgroundColor);
    return isTextLight === (readable === Color.WHITE) ? inks.text : readable;
  }

  function placeObject(
    object: SlideObject,
    column: TableSpan,
    alignment: Alignment,
    y: number,
    opacity: number,
  ): void {
    const bounds = ctx.boundsOf(object);
    if (bounds === null || opacity <= 0.001) {
      return;
    }
    const padding = getPadding(table);
    const [fraction] = ANCHORS[alignment];
    const space = column.size - 2 * padding.x - bounds.size.width;
    objects.push(
      Group([object], {
        x: column.start + padding.x + space * fraction - bounds.origin.x,
        y: y - bounds.size.height / 2 - bounds.origin.y,
        opacity,
      }),
    );
  }
}

/** How far across a cell its text is, and the point of the text that's there. */
const ANCHORS: Readonly<Record<Alignment, readonly [fraction: number, anchor: Anchor]>> = {
  [Alignment.LEFT]: [0, Anchor.LEFT],
  [Alignment.CENTER]: [0.5, Anchor.CENTER],
  [Alignment.RIGHT]: [1, Anchor.RIGHT],
};

function getLayout(table: TableProps, ctx: Context): TableLayout {
  const calculate = () => getTableLayout(table, ctx);
  // Objects in cells can change size without the table changing
  const hasObjects = table.rows.some((row) =>
    ("cells" in row ? row.cells : row).some(isObjectCell),
  );
  return hasObjects
    ? calculate()
    : ctx.memo(
        "layout",
        LAYOUT_KEYS.map((key) => table[key]),
        calculate,
      );
}

/** A row or column as it is now, partway through any change. */
interface MatchedSpan<T> extends TableSpan {
  readonly key: string;
  readonly from: T | undefined;
  readonly to: T | undefined;
  readonly fromIndex: number;
  readonly toIndex: number;
  /** Its place in the table, for showing some of them. */
  readonly index: number;
  readonly presence: number;
}

function matchSpans<T extends TableSpan & { readonly key: string }>(
  from: readonly T[],
  to: readonly T[],
  progress: number,
): MatchedSpan<T>[] {
  const fromIndices = new Map(from.map(({ key }, i) => [key, i]));
  const toIndices = new Map(to.map(({ key }, i) => [key, i]));
  return mergeKeys([...fromIndices.keys()], [...toIndices.keys()]).flatMap((key) => {
    const [fromIndex, toIndex] = [fromIndices.get(key) ?? -1, toIndices.get(key) ?? -1];
    const [a, b] = [from[fromIndex], to[toIndex]];
    const [start, end] = [(a ?? b)!, (b ?? a)!];
    const presence = lerp(a === undefined ? 0 : 1, b === undefined ? 0 : 1, progress);
    if (presence <= 0) {
      return [];
    }
    return [
      {
        key,
        from: a,
        to: b,
        fromIndex,
        toIndex,
        index: toIndex >= 0 ? toIndex : fromIndex,
        presence,
        start: lerp(start.start, end.start, progress),
        size: lerp(start.size, end.size, progress),
      },
    ];
  });
}

/** Returns each place that a row can be in, from the first to the last. */
function blendSlots(
  from: readonly TableSpan[],
  to: readonly TableSpan[],
  progress: number,
  height: number,
): (TableSpan & { readonly presence: number })[] {
  return Array.from({ length: Math.max(from.length, to.length) }, (_, i) => {
    const [a, b] = [from[i], to[i]];
    const [start, end] = [(a ?? b)!, (b ?? a)!];
    // The table's edge passes over the places that are being added or removed
    const top = Math.min(height, lerp(start.start, end.start, progress));
    return {
      start: top,
      size: Math.min(height - top, lerp(start.size, end.size, progress)),
      presence: lerp(a === undefined ? 0 : 1, b === undefined ? 0 : 1, progress),
    };
  }).filter(({ presence }) => presence > 0);
}

/** Whether a cell is highlighted, or a column's title if `row` is `null`. */
type HighlightTest = (row: string | null, column: string) => boolean;

function getHighlightTest(
  highlight: TableProps["highlight"],
  rows: readonly MatchedSpan<LaidOutRow>[],
  columns: readonly MatchedSpan<LaidOutColumn>[],
): HighlightTest {
  const names: readonly (string | number)[] =
    highlight === null
      ? []
      : typeof highlight === "string" || typeof highlight === "number"
        ? [highlight]
        : highlight;
  const rowKeys = new Set<string>();
  const columnKeys = new Set<string>();
  for (const name of names) {
    for (const row of rows) {
      const cells = [...(row.from?.cells ?? []), ...(row.to?.cells ?? [])];
      if (
        typeof name === "number" ? row.index === name : row.key === name || cells.includes(name)
      ) {
        rowKeys.add(row.key);
      }
    }
    for (const column of columns) {
      if ((column.to ?? column.from)!.title === name && name !== "") {
        columnKeys.add(column.key);
      }
    }
  }
  return (row, column) => {
    if (rowKeys.size === 0 && columnKeys.size === 0) {
      return false;
    }
    if (row === null) {
      return rowKeys.size === 0 && columnKeys.has(column);
    }
    return (
      (rowKeys.size === 0 || rowKeys.has(row)) && (columnKeys.size === 0 || columnKeys.has(column))
    );
  };
}

export type { TableCell, TableColumn, TableProps, TableRow } from "../utils/objects/table/types";
