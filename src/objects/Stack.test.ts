import { Alignment } from "../types/Alignment";
import { Rectangle } from "./Rectangle";
import { Row } from "./Row";
import { Stack } from "./Stack";

const items = [Rectangle(), Rectangle()];

test("Stack is a grid with one column", () => {
  expect(Stack(items, { gap: 40, alignX: Alignment.LEFT, x: 10 })).toMatchObject({
    objectType: "Grid",
    items,
    cols: 1,
    gapX: 0,
    gapY: 40,
    alignX: Alignment.LEFT,
    x: 10,
  });
});

test("Row is a grid with one row", () => {
  expect(Row(items, { gap: 40 })).toMatchObject({ items, cols: null, gapX: 40, gapY: 0 });
});
