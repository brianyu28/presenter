import { ComputedObject, ComputedObjectContext, defineObject } from "../computed/defineObject";
import { Alignment } from "../types/Alignment";
import { Anchor, DEFAULT_ANCHOR } from "../types/Anchor";
import { BoundingBox } from "../types/BoundingBox";
import { Position } from "../types/Position";
import { Size } from "../types/Size";
import { SlideObject } from "../types/SlideObject";
import { VerticalAlignment } from "../types/VerticalAlignment";
import { getBoundingBox } from "../utils/layout/getBoundingBox";
import { Group, SizedGroup } from "./Group";

/** A cell's size: a number of pixels, a function of the cell's row and column, or `null` to fit. */
export type GridCellSize = number | ((row: number, col: number) => number) | null;

export interface GridProps {
  /** The items, in reading order. `null` leaves a cell empty. */
  readonly items: readonly (SlideObject | null)[];

  /** How many columns there are. `null` puts every item in one row. */
  readonly cols: number | null;

  /** The width of each cell. `null` makes each column as wide as its widest item. */
  readonly cellWidth: GridCellSize;

  /** The height of each cell. `null` makes each row as tall as its tallest item. */
  readonly cellHeight: GridCellSize;

  /** Pixels between columns. */
  readonly gapX: number;

  /** Pixels between rows. */
  readonly gapY: number;

  /**
   * Where items sit across their cells. `null` puts each item at its own `x` from its cell's left
   * side, without measuring it.
   */
  readonly alignX: Alignment | null;

  /**
   * Where items sit up and down their cells. `null` puts each item at its own `y` from its cell's
   * top, without measuring it.
   */
  readonly alignY: VerticalAlignment | null;

  /** Which point of the grid sits at `(x, y)`. */
  readonly anchor: Anchor;
  readonly x: number;
  readonly y: number;
}

/** Objects laid out in rows and columns. */
export type Grid = ComputedObject<GridProps>;

interface GridLayout {
  /** Where each item's own origin goes, from the grid's top left corner. */
  readonly placed: readonly PlacedItem[];
  readonly size: Size;
}

/** Properties that change the layout, which the grid animates by moving items to their new places. */
const LAYOUT_KEYS = ["items", "cols", "cellWidth", "cellHeight", "alignX", "alignY"] as const;

const GridObject = /* @__PURE__ */ defineObject<GridProps>({
  type: "Grid",
  defaults: {
    items: [],
    cols: null,
    cellWidth: null,
    cellHeight: null,
    gapX: 0,
    gapY: 0,
    alignX: Alignment.CENTER,
    alignY: VerticalAlignment.MIDDLE,
    anchor: DEFAULT_ANCHOR,
    x: 0,
    y: 0,
  },
  discrete: [...LAYOUT_KEYS],
  draw: (grid, ctx) => {
    const to = getGridLayout(grid, ctx);
    const changes = LAYOUT_KEYS.map((key) => ctx.transition(key));
    if (changes.every((change) => change === null)) {
      return [placeItems(grid, to.size, to.placed)];
    }

    // Items in both layouts move between their cells, and the rest fade in or out where they are
    const progress = Math.max(...changes.map((change) => change?.progress ?? 0));
    const before: Record<string, unknown> = { ...grid };
    LAYOUT_KEYS.forEach((key, i) => {
      if (changes[i]) before[key] = changes[i].from;
    });
    const from = getGridLayout(before as unknown as GridProps, ctx);
    const placed: PlacedItem[] = [];
    // An object can be in more than one cell, so each time it's in the grid matches up once
    const arriving = new Set(to.placed);
    const endsByItem = new Map<SlideObject, PlacedItem[]>();
    for (const end of to.placed) {
      endsByItem.set(end.item, [...(endsByItem.get(end.item) ?? []), end]);
    }
    for (const start of from.placed) {
      const end = endsByItem.get(start.item)?.shift();
      if (end === undefined) {
        placed.push({ ...start, opacity: 1 - progress });
      } else {
        arriving.delete(end);
        placed.push({ item: start.item, at: mix(start.at, end.at, progress) });
      }
    }
    for (const end of arriving) {
      placed.push({ ...end, opacity: progress });
    }
    const size = Size({
      width: from.size.width + (to.size.width - from.size.width) * progress,
      height: from.size.height + (to.size.height - from.size.height) * progress,
    });
    return [placeItems(grid, size, placed)];
  },
});

interface PlacedItem {
  readonly item: SlideObject;
  readonly at: Position;
  readonly opacity?: number;
}

function placeItems(grid: GridProps, size: Size, items: readonly PlacedItem[]): Group {
  const { origin } = getBoundingBox(Position({ x: grid.x, y: grid.y }), grid.anchor, size);
  return Group(
    items.map(({ item, at, opacity = 1 }) => Group([item], { x: at.x, y: at.y, opacity })),
    { x: origin.x, y: origin.y, width: size.width, height: size.height },
  );
}

function getGridLayout(grid: GridProps, ctx: ComputedObjectContext<GridProps>): GridLayout {
  const { items, gapX, gapY, alignX, alignY } = grid;
  const cols = Math.max(1, Math.round(grid.cols ?? items.length));
  const rows = Math.ceil(items.length / cols);
  // Items are only measured if they're aligned, or if their cells fit them
  const isMeasured =
    alignX !== null || alignY !== null || grid.cellWidth === null || grid.cellHeight === null;
  const bounds = items.map((item) => (item !== null && isMeasured ? ctx.boundsOf(item) : null));
  const boundsAt = (row: number, col: number) => bounds[row * cols + col] ?? null;

  const colWidths = Array.from({ length: cols }, (_, col) =>
    Math.max(0, ...Array.from({ length: rows }, (_, row) => boundsAt(row, col)?.size.width ?? 0)),
  );
  const rowHeights = Array.from({ length: rows }, (_, row) =>
    Math.max(0, ...Array.from({ length: cols }, (_, col) => boundsAt(row, col)?.size.height ?? 0)),
  );
  const widthAt = (row: number, col: number) =>
    getCellSize(grid.cellWidth, row, col) ?? colWidths[col] ?? 0;
  const heightAt = (row: number, col: number) =>
    getCellSize(grid.cellHeight, row, col) ?? rowHeights[row] ?? 0;

  const placed: PlacedItem[] = [];
  let width = 0;
  let y = 0;
  for (let row = 0; row < rows; row++) {
    let x = 0;
    let rowHeight = 0;
    for (let col = 0; col < cols; col++) {
      const index = row * cols + col;
      const item = items[index] ?? null;
      const cellWidth = widthAt(row, col);
      const cellHeight = heightAt(row, col);
      if (item !== null) {
        const at = getAlignedPosition(grid, bounds[index] ?? null, x, y, cellWidth, cellHeight);
        placed.push({ item, at });
      }
      x += cellWidth + gapX;
      rowHeight = Math.max(rowHeight, cellHeight);
    }
    width = Math.max(width, x - gapX);
    y += rowHeight + gapY;
  }

  return { placed, size: Size({ width, height: Math.max(0, y - gapY) }) };
}

/** Returns where an item's origin goes so that its box sits in a cell as the grid aligns it. */
function getAlignedPosition(
  { alignX, alignY }: GridProps,
  bounds: BoundingBox | null,
  cellX: number,
  cellY: number,
  cellWidth: number,
  cellHeight: number,
): Position {
  const fractionX = alignX === Alignment.LEFT ? 0 : alignX === Alignment.CENTER ? 0.5 : 1;
  const fractionY =
    alignY === VerticalAlignment.TOP ? 0 : alignY === VerticalAlignment.MIDDLE ? 0.5 : 1;
  return Position({
    x:
      bounds === null || alignX === null
        ? cellX
        : cellX + (cellWidth - bounds.size.width) * fractionX - bounds.origin.x,
    y:
      bounds === null || alignY === null
        ? cellY
        : cellY + (cellHeight - bounds.size.height) * fractionY - bounds.origin.y,
  });
}

function getCellSize(size: GridCellSize, row: number, col: number): number | null {
  return typeof size === "function" ? size(row, col) : size;
}

function mix(from: Position, to: Position, progress: number): Position {
  return Position({
    x: from.x + (to.x - from.x) * progress,
    y: from.y + (to.y - from.y) * progress,
  });
}

/** The options of `Grid.cells`, which lays out cells like `Grid` did before Presenter.js 0.15. */
export interface GridCellsProps {
  readonly anchor: Anchor;
  readonly cols: number;
  readonly rows: number;
  readonly gapX: number;
  readonly gapY: number;
  /** Additional properties for the group that holds the grid. */
  readonly groupProps: Partial<SizedGroup>;
  /** The width of each cell, or a function of its row and column. */
  readonly width: number | ((row: number, col: number) => number);
  /** The height of each cell, or a function of its row and column. */
  readonly height: number | ((row: number, col: number) => number);
  /** Makes the object in each cell. `null` leaves a cell empty. */
  readonly objects: (row: number, col: number) => SlideObject | null;
  readonly x: number;
  readonly y: number;
}

/**
 * Makes a grid of fixed-size cells, with each object placed by its own `x` and `y` from its cell's
 * top left corner, in a group that can be animated like any other. This is how `Grid` worked
 * before Presenter.js 0.15, so older presentations can change `Grid(` to `Grid.cells(`.
 */
function cells(props: Partial<GridCellsProps>): {
  readonly grid: SizedGroup;
  readonly objects: (SlideObject | null)[][];
} {
  const {
    anchor = DEFAULT_ANCHOR,
    cols = 1,
    rows = 1,
    gapX = 0,
    gapY = 0,
    groupProps = {},
    width = 0,
    height = 0,
    x = 0,
    y = 0,
    objects = () => null,
  } = props;

  const grid: (SlideObject | null)[][] = Array.from({ length: rows }, (_, row) =>
    Array.from({ length: cols }, (_, col) => objects(row, col)),
  );
  const cellWidth = (row: number, col: number) =>
    typeof width === "function" ? width(row, col) : width;
  const cellHeight = (row: number, col: number) =>
    typeof height === "function" ? height(row, col) : height;

  let gridWidth = 0;
  let gridHeight = 0;
  for (let row = 0; row < rows; row++) {
    let rowWidth = 0;
    let rowHeight = 0;
    for (let col = 0; col < cols; col++) {
      rowWidth += cellWidth(row, col) + (col > 0 ? gapX : 0);
      rowHeight = Math.max(rowHeight, cellHeight(row, col));
    }
    gridWidth = Math.max(gridWidth, rowWidth);
    gridHeight += rowHeight + (row > 0 ? gapY : 0);
  }

  const inner = GridObject({
    items: grid.flat(),
    cols,
    cellWidth,
    cellHeight,
    gapX,
    gapY,
    alignX: null,
    alignY: null,
  });
  return {
    grid: Group([inner], { x, y, anchor, width: gridWidth, height: gridHeight, ...groupProps }),
    objects: grid,
  };
}

/**
 * Lays out objects in rows and columns. Each item stays an object of its own, which can be
 * animated as usual, and animating `items` or `cols` moves items to their new cells.
 */
export const Grid = /* @__PURE__ */ Object.assign(GridObject, { cells });
