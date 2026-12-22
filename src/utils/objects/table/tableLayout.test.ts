import { fitWidths, getTableColumns, getTableRows } from "./tableLayout";

describe("getTableRows", () => {
  it("matches rows by key or first cell, telling apart those that are the same", () => {
    const rows = getTableRows([["A", 1], { cells: ["B", 2], key: "b" }, ["A", 3], [null, 4]]);
    expect(rows.map(({ key }) => key)).toEqual([...new Set(rows.map(({ key }) => key))]);
    expect(rows[0]!.key).toBe("A");
    expect(rows[1]!.key).toBe("b");
  });

  it("makes columns for every cell, even without titles", () => {
    expect(getTableColumns({ columns: ["Name"] }, [{ cells: ["A", 1, 2] }])).toHaveLength(3);
  });
});

describe("fitWidths", () => {
  it("shares extra space in proportion", () => {
    expect(fitWidths([100, 300], [50, 50], [false, false], 800)).toEqual([200, 600]);
  });

  it("leaves columns with their own width alone, and never cuts through words", () => {
    const widths = fitWidths([100, 100, 800], [100, 90, 200], [true, false, false], 600);
    expect(widths.map(Math.round)).toEqual([100, 90, 410]);
  });
});
