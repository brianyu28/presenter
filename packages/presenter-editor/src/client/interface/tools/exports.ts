import { ExportKind } from "../../../shared/protocol";
import { Child, createElement } from "../dom";

const EXPORTS: { kind: ExportKind; name: string; description: string }[] = [
  { kind: "pdf", name: "PDF", description: "A page for each build" },
  { kind: "powerpoint", name: "PowerPoint", description: "A slide for each build" },
  { kind: "images", name: "Images", description: "A PNG of each build" },
  { kind: "notes", name: "Speaker notes", description: "Notes next to each build" },
];

/** Lists the ways to export the presentation. */
export function createExportContents(
  onExport: (kind: ExportKind) => void,
  close: () => void,
): Child[] {
  return [
    createElement("h3", {}, ["Export"]),
    ...EXPORTS.map(({ description, kind, name }) =>
      createElement(
        "button",
        {
          className: "export-choice",
          title: description,
          onclick: () => {
            close();
            onExport(kind);
          },
        },
        [name],
      ),
    ),
  ];
}

// Grid
