import { ComputedObjectContext } from "../../../computed/defineObject";
import { Text } from "../../../objects/Text";
import { formatNumber } from "../../../text/formatNumber";
import { getLineBreakIndices } from "../../../text/getLineBreakIndices";
import { Alignment } from "../../../types/Alignment";
import { Color } from "../../../types/Color";
import { SlideObject } from "../../../types/SlideObject";
import { getUniqueKeys } from "../chart/math";
import { TableCell, TableColumn, TableProps, TableRow } from "./types";

/** A part of a table along one of its sides: a row or a column. */
export interface TableSpan {
  readonly start: number;
  readonly size: number;
}

export interface LaidOutColumn extends TableSpan {
  /** Whether it is too narrow for a word in it, which has to wrap partway through. */
  readonly breaksWords: boolean;
  readonly key: string;
  readonly title: string;
  readonly alignment: Alignment;
  readonly write: (value: number, decimals: number | null) => string;
  readonly color: Color | null;
  readonly backgroundColor: Color | null;
}

export interface LaidOutRow extends TableSpan {
  readonly key: string;
  readonly cells: readonly TableCell[];
  readonly color: Color | null;
  readonly backgroundColor: Color | null;
}

/** Where everything goes in a table that isn't changing. */
export interface TableLayout {
  readonly columns: readonly LaidOutColumn[];
  readonly rows: readonly LaidOutRow[];
  readonly headerHeight: number;
  readonly headerFontSize: number;
  readonly width: number;
  readonly height: number;
}

export function isObjectCell(cell: TableCell | undefined): cell is SlideObject {
  return typeof cell === "object" && cell !== null;
}

/** Returns each row with what matches it up with itself when the table changes. */
export function getTableRows(rows: TableProps["rows"]): (TableRow & { readonly key: string })[] {
  const list = rows.map((row): TableRow => ("cells" in row ? row : { cells: row }));
  const keys = getUniqueKeys(
    list.map(({ key, cells }, i) => {
      const name = cells[0];
      return (
        key ?? (isObjectCell(name) || name === undefined || name === null ? `#${i}` : `${name}`)
      );
    }),
  );
  return list.map((row, i) => ({ ...row, key: keys[i]! }));
}

export function getTableColumns(
  { columns }: Pick<TableProps, "columns">,
  rows: readonly TableRow[],
): (TableColumn & { readonly key: string; readonly alignment: Alignment })[] {
  const count = Math.max(columns?.length ?? 0, ...rows.map(({ cells }) => cells.length));
  const list = Array.from({ length: count }, (_, c): TableColumn => {
    const column = columns?.[c] ?? "";
    return typeof column === "string" ? { title: column } : column;
  });
  const keys = getUniqueKeys(list.map(({ title }, c) => (title === "" ? `#${c}` : title)));
  return list.map((column, c) => {
    const cells = rows.map(({ cells }) => cells[c] ?? null).filter((cell) => cell !== null);
    const isNumeric = cells.length > 0 && cells.every((cell) => typeof cell === "number");
    return {
      ...column,
      key: keys[c]!,
      alignment: column.alignment ?? (isNumeric ? Alignment.RIGHT : Alignment.LEFT),
    };
  });
}

/** Returns the function that writes a column's numbers, rounding those that are changing. */
export function getColumnWriter(
  format: TableColumn["format"],
  cells: readonly TableCell[],
): LaidOutColumn["write"] {
  if (typeof format === "function") {
    return (value, decimals) =>
      format(decimals === null ? value : Math.round(value * 10 ** decimals) / 10 ** decimals);
  }
  // Numbers under 10,000 are written plainly, since they might be years
  const useGrouping = cells.some((cell) => typeof cell === "number" && Math.abs(cell) >= 10_000);
  return (value, decimals) => formatNumber(value, format ?? { useGrouping }, decimals);
}

export function getPadding({ fontSize, paddingX, paddingY }: TableProps) {
  return { x: paddingX ?? fontSize * 0.5, y: paddingY ?? fontSize * 0.35 };
}

export function createCellText(
  { fontFamily, fontSize }: Pick<TableProps, "fontFamily" | "fontSize">,
  text: string,
  props: Partial<Text> = {},
): Text {
  return Text(text, { fontFamily, fontSize, ...props });
}

export function getTableLayout(
  table: TableProps,
  ctx: Pick<ComputedObjectContext<TableProps>, "measureText" | "boundsOf">,
): TableLayout {
  const padding = getPadding(table);
  const tableRows = getTableRows(table.rows);
  const tableColumns = getTableColumns(table, tableRows);
  const writers = tableColumns.map(({ format }, c) =>
    getColumnWriter(
      format,
      tableRows.map(({ cells }) => cells[c] ?? null),
    ),
  );
  const hasHeader = table.columns !== null;
  const headerStyle = {
    fontSize: table.headerFontSize ?? table.fontSize,
    fontWeight: table.headerFontWeight,
  };

  const measureText = (text: string, props: Partial<Text> = {}) =>
    ctx.measureText(createCellText(table, text, props));
  const getCellText = (cell: string | number, c: number) =>
    typeof cell === "string" ? cell : writers[c]!(cell, null);

  // How wide each column's contents are, and how narrow they can be made by wrapping text
  const natural: number[] = [];
  const narrowest: number[] = [];
  const words: number[] = [];
  tableColumns.forEach((column, c) => {
    let widest = 0;
    let widestWord = 0;
    const include = (text: string, props?: Partial<Text>) => {
      widest = Math.max(widest, measureText(text, props).width);
      const starts = [0, ...getLineBreakIndices(text)];
      for (const [i, start] of starts.entries()) {
        const word = text.slice(start, starts[i + 1]).trim();
        widestWord = Math.max(widestWord, measureText(word, props).width);
      }
    };
    if (hasHeader) {
      include(column.title, headerStyle);
    }
    for (const { cells } of tableRows) {
      const cell = cells[c];
      if (isObjectCell(cell)) {
        const width = ctx.boundsOf(cell)?.size.width ?? 0;
        widest = Math.max(widest, width);
        widestWord = Math.max(widestWord, width);
      } else if (cell !== undefined && cell !== null) {
        include(getCellText(cell, c));
      }
    }
    // A little extra, so that rounding doesn't wrap text that's exactly as wide as its column
    natural.push(column.width ?? widest + 2 * padding.x + 1);
    words.push(widestWord + 2 * padding.x + 1);
    narrowest.push(column.width ?? words[c]!);
  });
  const widths = fitWidths(
    natural,
    narrowest,
    tableColumns.map(({ width }) => width !== undefined),
    table.width,
  );

  const measureCell = (cell: TableCell | undefined, c: number, props?: Partial<Text>) => {
    if (cell === undefined || cell === null) {
      return 0;
    }
    return isObjectCell(cell)
      ? (ctx.boundsOf(cell)?.size.height ?? 0)
      : measureText(getCellText(cell, c), {
          ...props,
          width: Math.max(1, widths[c]! - 2 * padding.x),
        }).height;
  };
  const lineHeight = measureText("0").height;
  const headerHeight = hasHeader
    ? Math.max(
        measureText("0", headerStyle).height,
        ...tableColumns.map(({ title }, c) => measureCell(title, c, headerStyle)),
      ) +
      2 * padding.y
    : 0;

  let y = headerHeight;
  const rows = tableRows.map((row): LaidOutRow => {
    const size =
      Math.max(lineHeight, ...row.cells.map((cell, c) => measureCell(cell, c))) + 2 * padding.y;
    const start = y;
    y += size;
    return {
      key: row.key,
      cells: row.cells,
      color: row.color ?? null,
      backgroundColor: row.backgroundColor ?? null,
      start,
      size,
    };
  });
  let x = 0;
  const columns = tableColumns.map((column, c): LaidOutColumn => {
    const start = x;
    x += widths[c]!;
    const size = widths[c]!;
    const breaksWords = size < words[c]!;
    return {
      key: column.key,
      title: column.title,
      alignment: column.alignment,
      write: writers[c]!,
      color: column.color ?? null,
      backgroundColor: column.backgroundColor ?? null,
      start,
      size,
      breaksWords,
    };
  });
  return {
    columns,
    rows,
    headerHeight,
    headerFontSize: headerStyle.fontSize,
    width: x,
    height: y,
  };
}

/**
 * Returns the widths of columns in a table that has a width of its own. Columns share any extra
 * space, or give up space by wrapping their text, in proportion to how wide they are.
 */
export function fitWidths(
  natural: readonly number[],
  narrowest: readonly number[],
  isFixed: readonly boolean[],
  tableWidth: number | null,
): number[] {
  const widths = [...natural];
  if (tableWidth === null || widths.length === 0) {
    return widths;
  }
  const isEveryFixed = isFixed.every(Boolean);
  let flexible = widths.map((_, i) => i).filter((i) => isEveryFixed || !isFixed[i]);
  // Columns that can't be any narrower keep their width, and the rest share what's left
  while (flexible.length > 0) {
    const used = widths.reduce((sum, width, i) => (flexible.includes(i) ? sum : sum + width), 0);
    const wanted = flexible.reduce((sum, i) => sum + natural[i]!, 0);
    const scale = Math.max(0, tableWidth - used) / wanted;
    const tooNarrow = isEveryFixed
      ? []
      : flexible.filter((i) => natural[i]! * scale < narrowest[i]!);
    if (tooNarrow.length === 0) {
      for (const i of flexible) {
        widths[i] = natural[i]! * scale;
      }
      break;
    }
    for (const i of tooNarrow) {
      widths[i] = narrowest[i]!;
    }
    flexible = flexible.filter((i) => !tooNarrow.includes(i));
  }
  return widths;
}
