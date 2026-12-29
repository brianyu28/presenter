import { ComputedObject, ComputedObjectContext, defineObject } from "../computed/defineObject";
import { blend, getPresence, matchParts, Weighted } from "../computed/weighted";
import { getWrittenDecimals } from "../text/formatNumber";
import { getLineBreakIndices } from "../text/getLineBreakIndices";
import { Alignment } from "../types/Alignment";
import { Anchor, DEFAULT_ANCHOR } from "../types/Anchor";
import { Color, DEFAULT_COLOR } from "../types/Color";
import { FontWeight } from "../types/FontWeight";
import { Position } from "../types/Position";
import { Size } from "../types/Size";
import { SlideObject } from "../types/SlideObject";
import { getBoundingBox } from "../utils/layout/getBoundingBox";
import { createPath, getInks } from "../utils/objects/chart/ChartStyle";
import { clampUnit, getReadableColor, lerp } from "../utils/objects/chart/math";
import { getBoxPath } from "../utils/objects/chart/shapes";
import { describeTable } from "../utils/objects/table/describeTable";
import {
  createCellText,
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
  const layouts = ctx.layouts(LAYOUT_KEYS, (props) => getLayout(props, ctx));
  const size = Size({
    width: blend(layouts, ({ width }) => width),
    height: blend(layouts, ({ height }) => height),
  });
  if (size.width <= 0 || size.height <= 0) {
    return [];
  }
  const inks = getInks({ ...table, axisColor: null });
  const headerHeight = blend(layouts, (layout) => layout.headerHeight);
  const getLineWidth = (key: "lineWidth" | "headerLineWidth", automatic: number) => {
    const change = get(key);
    return lerp(change.from ?? automatic, change.to ?? automatic, change.progress);
  };
  const lineWidth = getLineWidth("lineWidth", table.fontSize * 0.035);
  const headerLineWidth = getLineWidth("headerLineWidth", lineWidth * 1.5);
  const { cornerRadius } = table;

  const columns = matchSpans(layouts, (layout) => layout.columns);
  const rows = matchSpans(layouts, (layout) => layout.rows);
  const getShown = (key: "rowsShown" | "columnsShown", count: number) => {
    const change = get(key);
    return change.from === null && change.to === null
      ? Infinity
      : lerp(change.from ?? count, change.to ?? count, change.progress);
  };
  const rowsShown = getShown(
    "rowsShown",
    Math.max(...layouts.map(({ value }) => value.rows.length)),
  );
  const columnsShown = getShown(
    "columnsShown",
    Math.max(...layouts.map(({ value }) => value.columns.length)),
  );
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

  // Stripes, lines and the colors of columns stay where they are while rows move over them
  const slots = getSlots(layouts, size.height);
  if (table.stripeColor !== null) {
    for (const [i, { start, size: height, presence }] of slots.entries()) {
      if (i % 2 === 1) {
        objects.push(...fill(0, start, size.width, start + height, table.stripeColor, presence));
      }
    }
  }
  for (const column of columns) {
    const color = column.latest.backgroundColor;
    if (color !== null) {
      const right = column.start + column.size;
      const opacity = getColumnOpacity(column);
      objects.push(...fill(column.start, headerHeight, right, size.height, color, opacity));
    }
  }
  for (const row of rows) {
    const color = row.latest.backgroundColor;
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
  columns.forEach(drawHeader);
  for (const row of rows) {
    for (const column of columns) {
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
    const { alignment, size: restingWidth, title } = column.latest;
    const color =
      table.headerColor ??
      (table.headerBackgroundColor === null
        ? inks.muted
        : getReadableColor(table.headerBackgroundColor));
    const opacity =
      getColumnOpacity(column) * blend(layouts, (layout) => (layout.headerHeight > 0 ? 1 : 0));
    drawText(title, column, restingWidth, alignment, headerHeight / 2, opacity, {
      color,
      fontSize: blend(layouts, (layout) => layout.headerFontSize),
      fontWeight: table.headerFontWeight,
    });
  }

  function drawText(
    text: string,
    column: MatchedSpan<LaidOutColumn>,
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
    // A number that's counting, or text that's growing, can be too wide for a moment without spaces
    const canWrap = column.latest.breaksWords || getLineBreakIndices(text).length > 0;
    const isWrapped = canWrap && ctx.measureText(label).width > textWidth + 0.5;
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
    const place = (
      cell: TableCell,
      amount: number,
      restingWidth: number,
      decimals: number | null = null,
    ) => {
      const { alignment, write } = column.latest;
      const y = row.start + row.size / 2;
      if (isObjectCell(cell)) {
        placeObject(cell, column, alignment, y, amount * opacity);
      } else if (cell !== null) {
        const text = typeof cell === "string" ? cell : write(cell, decimals);
        const color = getCellColor(row.latest, column.latest);
        drawText(text, column, restingWidth, alignment, y, amount * opacity, { color });
      }
    };

    // Cells of rows and columns that some layouts don't have come and go with them
    const sides = layouts.flatMap(({ value: layout, weight }) => {
      const c = layout.columns.findIndex(({ key }) => key === column.key);
      const cells = layout.rows.find(({ key }) => key === row.key)?.cells;
      return c < 0 || cells === undefined || weight === 0
        ? []
        : [{ value: { cell: cells[c] ?? null, width: layout.columns[c]!.size }, weight }];
    });
    const contents = matchParts(
      sides,
      (side) => [side],
      ({ cell }) => cell,
    );
    const numbers = contents
      .map((content) => content[0]!.value.cell)
      .filter((cell) => typeof cell === "number");
    if (contents.length > 1 && numbers.length === contents.length) {
      // Numbers count from one to the other
      const decimals = Math.max(...numbers.map(getWrittenDecimals));
      const number = blend(sides, ({ cell }) => cell as number);
      place(number, 1, sides.at(-1)!.value.width, decimals);
      return;
    }
    for (const content of contents) {
      const amount = getPresence(content) / getPresence(sides);
      const { cell, width } = content.at(-1)!.value;
      place(cell, contents.length === 1 ? 1 : clampUnit(2 * amount - 1), width);
    }
  }

  function getCellColor(row: LaidOutRow, column: LaidOutColumn): Color {
    if (row.color !== null) {
      return row.color;
    }
    // A column's text color is chosen for its own background, which a row's can cover
    const isRowFilled = row.backgroundColor !== null && row.backgroundColor.alpha >= 0.5;
    if (column.color !== null && !isRowFilled) {
      return column.color;
    }
    const color = column.color ?? inks.text;
    const backgroundColor = isRowFilled ? row.backgroundColor : column.backgroundColor;
    if (backgroundColor === null || backgroundColor.alpha < 0.5) {
      return color;
    }
    // The color is kept if it's light on dark, or dark on light
    const isTextLight = getReadableColor(color) !== Color.WHITE;
    const readable = getReadableColor(backgroundColor);
    return isTextLight === (readable === Color.WHITE) ? color : readable;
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
  readonly sides: readonly Weighted<T>[];
  /** How it is in the last layout that has it. */
  readonly latest: T;
  /** Its place in the table, for showing some of them. */
  readonly index: number;
  readonly presence: number;
}

function matchSpans<T extends TableSpan & { readonly key: string }>(
  layouts: readonly Weighted<TableLayout>[],
  getSpans: (layout: TableLayout) => readonly T[],
): MatchedSpan<T>[] {
  return matchParts(
    layouts,
    (layout) => getSpans(layout).map((span, index) => ({ ...span, index })),
    ({ key }) => key,
  )
    .map((sides) => {
      const latest = sides.at(-1)!.value;
      return { key: latest.key, sides, latest, index: latest.index, ...blendSpan(sides) };
    })
    .sort((a, b) => a.index - b.index);
}

/** Returns each place that a row can be in, from the first to the last. */
function getSlots(layouts: readonly Weighted<TableLayout>[], height: number) {
  const slots = matchParts(
    layouts,
    ({ rows }) => rows.map((row, index) => ({ ...row, index })),
    ({ index }) => index,
  );
  return slots.map(blendSpan).map(({ presence, size, start }) => {
    // The table's edge passes over the places that are being added or removed
    const top = Math.min(height, start);
    return { start: top, size: Math.min(height - top, size), presence };
  });
}

function blendSpan(sides: readonly Weighted<TableSpan>[]) {
  return {
    start: blend(sides, ({ start }) => start),
    size: blend(sides, ({ size }) => size),
    presence: getPresence(sides),
  };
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
      const cells = row.sides.flatMap(({ value }) => value.cells);
      if (
        typeof name === "number" ? row.index === name : row.key === name || cells.includes(name)
      ) {
        rowKeys.add(row.key);
      }
    }
    for (const column of columns) {
      if (column.latest.title === name && name !== "") {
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
