import { Api, HistoryState, ModelPlacement } from "../shared/protocol";
import { Located, withoutTypes } from "./ast";
import { addProperties } from "./codeEdits";
import { EditorError } from "./EditorError";
import { insertIntoList } from "./listEdits";
import { findOptionValue, insertIntoArguments } from "./OptionEditor";
import { PRESENTER, PRESENTER_3D } from "./presenterApi";
import { MODEL_FILES, PublicFiles } from "./PublicFiles";
import { Draft, SlideCode } from "./SlideCode";
import { SlideEditor } from "./SlideEditor";

type Request<K extends keyof Api> = Parameters<Api[K]>[0];

/** Adds 3D models to scenes, and parts of models to the ones that can be changed and animated. */
export class ThreeEditor {
  constructor(
    private readonly slideCode: SlideCode,
    private readonly slideEditor: SlideEditor,
    private readonly publicFiles: PublicFiles,
  ) {}

  addSceneWithModel({
    floorY,
    model,
    name,
    placement,
    slide,
    upload,
  }: Request<"addSceneWithModel">): Promise<HistoryState> {
    const { height, width, x, y } = placement;
    if (!Number.isFinite(floorY)) {
      throw new EditorError("The model couldn't be placed in the scene.");
    }
    return this.publicFiles.use(name, upload, MODEL_FILES, ({ changes, path }) => {
      const createCode = (draft: Draft) => {
        const { imports } = draft;
        const scene = imports.add(PRESENTER_3D.package, PRESENTER_3D.scene);
        const anchor = imports.add(PRESENTER.package, PRESENTER.anchor);
        const toneMapping = imports.add(PRESENTER_3D.package, PRESENTER_3D.toneMapping);
        // The camera is a little above the model, and its shadow falls on the floor below it, with
        // lighting that shows its shape
        return [
          `${scene}([${createModelCode(draft, path, model)}], {`,
          `  anchor: ${anchor}.CENTER,`,
          `  x: ${x}, y: ${y}, width: ${width}, height: ${height},`,
          "  cameraY: 1,",
          "  shadows: true,",
          `  shadowFloorY: ${formatNumber(floorY)},`,
          "  environmentLightIntensity: 0.6,",
          `  toneMapping: ${toneMapping}.NEUTRAL,`,
          "})",
        ].join("\n");
      };
      return this.slideEditor.insertObjects(
        slide,
        [{ componentName: PRESENTER_3D.scene, resultKey: null, createCode }],
        changes,
      );
    });
  }

  addModelToScene({
    model,
    name,
    scene,
    upload,
  }: Request<"addModelToScene">): Promise<HistoryState> {
    const { call, module } = this.slideCode.getCall(scene);
    const meshes = call.arguments[0] as Located | undefined;
    const list = meshes && withoutTypes(meshes);
    if (list?.type !== "ArrayExpression") {
      throw new EditorError("This scene's objects are set by other code, so add the model there.");
    }
    return this.publicFiles.use(name, upload, MODEL_FILES, ({ changes, path }) => {
      const draft = this.slideCode.createDraft(module);
      const code = createModelCode(draft, path, model);
      insertIntoList(draft.output, module.code, list.elements as Located[], [code], list.start + 1);
      return this.slideCode.apply(draft, changes);
    });
  }

  addModelNode({ name, path, site }: Request<"addModelNode">): Promise<HistoryState> {
    const { call, module } = this.slideCode.getCall(site);
    const draft = this.slideCode.createDraft(module);
    const callee = draft.imports.add(PRESENTER_3D.package, PRESENTER_3D.modelNode);
    const target =
      path === undefined ? `name: ${JSON.stringify(name)}` : `path: ${JSON.stringify(path)}`;
    const text = `${callee}({ ${target} })`;
    const existing = findOptionValue(call, [0, "nodes"]);
    const argument = call.arguments[0] as Located | undefined;
    if (existing !== null) {
      const list = withoutTypes(existing.node);
      if (list.type !== "ArrayExpression") {
        throw new EditorError("This model's parts are set by other code, so add it there.");
      }
      insertIntoList(draft.output, module.code, list.elements as Located[], [text], list.start + 1);
    } else if (argument === undefined) {
      insertIntoArguments(draft, call, [`{ nodes: [${text}] }`]);
    } else {
      const { end, start, type } = withoutTypes(argument);
      if (type !== "ObjectExpression") {
        throw new EditorError("This model's options are set by other code, so add the part there.");
      }
      addProperties(draft.output, module, {
        type: "add-properties",
        module: module.key,
        target: "object",
        start,
        end,
        path: [],
        properties: [{ key: "nodes", text: `[${text}]` }],
      });
    }
    return this.slideCode.apply(draft);
  }
}

/** Returns code for a model from a file in the public folder, leaving out options it doesn't need. */
function createModelCode({ imports }: Draft, src: string, model: ModelPlacement): string {
  const { scale, x, y, z } = model;
  if (![scale, x, y, z].every(Number.isFinite) || scale <= 0) {
    throw new EditorError("The model couldn't be placed in the scene.");
  }
  const options = [
    `src: ${JSON.stringify(src)}`,
    ...Object.entries({ x, y, z })
      .filter(([, value]) => formatNumber(value) !== "0")
      .map(([key, value]) => `${key}: ${formatNumber(value)}`),
    // Models can need tiny scales, like ones measured in millimeters
    ...(scale === 1 ? [] : [`scale: ${Number(scale.toPrecision(3))}`]),
  ];
  return `${imports.add(PRESENTER_3D.package, PRESENTER_3D.model)}({ ${options.join(", ")} })`;
}

/** Writes a number for code, rounded to the nearest thousandth. */
function formatNumber(value: number): string {
  return String(Number(value.toFixed(3)) || 0);
}
