import { Text } from "../../../objects/Text";
import { getTextContent } from "../../../text/getTextContent";
import { ObjectType } from "../../../types/ObjectType";
import { SlideObject } from "../../../types/SlideObject";
import { TextParagraph } from "../../../types/TextParagraph";
import { getColumnWriter, getTableColumns, getTableRows, isObjectCell } from "./tableLayout";
import { TableCell, TableProps } from "./types";

/** Longer tables than this are cut off. */
const MAX_ROWS = 30;

/** Returns the text of the part of a table that's shown, for people who can't see it. */
export function describeTable(table: TableProps): string {
  const allRows = getTableRows(table.rows);
  const allColumns = getTableColumns(table, allRows);
  const columns = allColumns.slice(0, Math.ceil(table.columnsShown ?? allColumns.length));
  const rows = allRows.slice(0, Math.ceil(table.rowsShown ?? allRows.length));
  const writers = columns.map(({ format }, c) =>
    getColumnWriter(
      format,
      allRows.map(({ cells }) => cells[c] ?? null),
    ),
  );

  const lines = [
    ...(table.columns === null ? [] : [columns.map(({ title }) => title)]),
    ...rows
      .slice(0, MAX_ROWS)
      .map(({ cells }) => columns.map((_, c) => describeCell(cells[c] ?? null, writers[c]!))),
  ].map((texts) => `${texts.map((text) => (text === "" ? "blank" : text)).join(", ")}.`);
  if (rows.length > MAX_ROWS) {
    lines.push(`And ${rows.length - MAX_ROWS} more rows.`);
  }
  return ["Table.", ...lines].join(" ");
}

function describeCell(
  cell: TableCell,
  write: (value: number, decimals: number | null) => string,
): string {
  if (cell === null) {
    return "";
  }
  if (isObjectCell(cell)) {
    return cell.description ?? (isText(cell) ? getPlainText(cell) : "");
  }
  return typeof cell === "string" ? cell : write(cell, null);
}

function isText(object: SlideObject): object is Text {
  return object.objectType === ObjectType.TEXT;
}

function getPlainText(text: Text): string {
  const content = getTextContent(text);
  return typeof content === "string"
    ? content
    : content
        .flatMap((line) => (Array.isArray(line) ? line : (line as TextParagraph).units))
        .map((unit) => (typeof unit === "string" ? unit : unit.text))
        .join("");
}
