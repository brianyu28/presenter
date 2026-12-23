import { getObjectChildren, type SlideObject } from "presenter";

import type { ModelPlacement, PublicFile } from "../../shared/protocol";
import { api } from "../api";
import type { Editor } from "../editor";
import type { ObjectInsertion } from "../edits/ObjectInsertion";
import { withFeaturePackages } from "../edits/featurePackages";
import { loadPublicFile, uploadFile } from "../edits/publicFiles";
import { createElement } from "../interface/dom";
import { showContextMenu } from "../interface/menu";
import { getObjectAtPath, ObjectPath } from "../session/objects";
import {
  findThreeScenes,
  isThreeScene,
  loadThreeApi,
  ThreeApi,
  ThreeSceneObject,
} from "./threeApi";

/** A point on the screen, like where something was dropped */
type Point = Pick<MouseEvent, "clientX" | "clientY">;

/** The corners of the box around a model, in its own units */
interface ModelBox {
  readonly min: readonly number[];
  readonly max: readonly number[];
}

/** Models that are a single file, which a .gltf usually isn't, since it has others next to it */
export const MODEL_FILE = /\.glb$/i;
/** How much of the camera's view a new model takes up, top to bottom */
const MODEL_VIEW_FRACTION = 0.55;
/** What a scene's camera sees, which a new model is sized to fit */
interface CameraView {
  readonly cameraType?: string;
  readonly cameraX: number;
  readonly cameraY: number;
  readonly cameraZ: number;
  readonly cameraFov: number;
  readonly cameraOrthographicHeight: number | null;
  readonly targetX: number;
  readonly targetY: number;
  readonly targetZ: number;
}

/** A new scene's camera, a little above the model, which is in the middle of the scene */
const NEW_SCENE_CAMERA: CameraView = {
  cameraX: 0,
  cameraY: 1,
  cameraZ: 5,
  cameraFov: 50,
  cameraOrthographicHeight: null,
  targetX: 0,
  targetY: 0,
  targetZ: 0,
};

/** Adds 3D models to slides, in a scene of their own or in one that's already there. */
export class ModelInsertion {
  /** Chooses a 3D model file to add */
  readonly input = createElement("input", {
    type: "file",
    accept: ".glb",
    hidden: true,
    onchange: () => {
      const [file] = this.input.files ?? [];
      if (file !== undefined) {
        void this.addModelFile(file);
      }
      this.input.value = "";
    },
  });

  constructor(
    private readonly editor: Editor,
    private readonly insertion: ObjectInsertion,
  ) {}

  /**
   * Adds a model from a file, which is copied into the presentation's public folder. If the slide
   * has scenes already, this asks which to add it to, with a menu at a point on the screen.
   */
  async addModelFile(file: File, point?: Point): Promise<void> {
    if (!MODEL_FILE.test(file.name)) {
      this.editor.messages.showNote(
        `Only .glb models can be added here, so ${file.name} wasn’t. Convert it to .glb, or add it in code.`,
      );
      return;
    }
    await this.withThree(async (three) => {
      const box = await this.measure(three, file.name, await file.arrayBuffer());
      if (box === null) {
        return;
      }
      const scene = await this.chooseScene(point);
      // Large files take a while to copy, so that only starts once it's clear where the model goes
      const upload = scene === undefined ? null : await uploadFile(this.editor, file);
      if (scene !== undefined && upload !== null) {
        await this.editor.edits.run(() => this.insertModel(file.name, upload, box, scene));
      }
    });
  }

  /**
   * Adds a model that's already in the presentation's public folder. Scenes that show the same model
   * share its file, which is only loaded once.
   */
  async addDeckModel(model: PublicFile): Promise<void> {
    await this.withThree(async (three) => {
      const contents = await loadPublicFile(this.editor, model);
      const box = contents === null ? null : await this.measure(three, model.name, contents);
      if (box === null) {
        return;
      }
      const scene = await this.chooseScene();
      if (scene !== undefined) {
        await this.editor.edits.run(() => this.insertModel(model.name, null, box, scene));
      }
    });
  }

  /**
   * Runs something with the presentation's own copy of Presenter.js 3D, offering first to install
   * three if it isn't there.
   */
  private withThree(run: (three: ThreeApi) => Promise<void>): Promise<void> {
    return withFeaturePackages(
      this.editor,
      {
        feature: "models",
        name: "three",
        reason: "3D models are drawn with three",
        action: "Install and Add Model",
      },
      async () => {
        const three = await loadThreeApi(this.editor);
        if (three === null) {
          // Before 0.14, Presenter.js only drew 3D with renderers that the presentation added itself
          this.editor.messages.showNote(
            "To show 3D models, update Presenter.js, or add getThreeObjectRenderers from presenter/3d to the presentation’s renderer.",
          );
          return;
        }
        await run(three);
      },
    );
  }

  /** Returns the box around a model in a file, or null if it can't be read, after saying why. */
  private async measure(
    three: ThreeApi,
    name: string,
    contents: ArrayBuffer,
  ): Promise<ModelBox | null> {
    try {
      return await three.measureModelFile(contents);
    } catch (error) {
      console.warn(error);
      this.editor.messages.showNote(`${name} couldn’t be read as a 3D model.`);
      return null;
    }
  }

  /**
   * Asks which scene on the slide to add a model to, if it has any whose objects can be changed
   * here. Returns where the scene is, or null for a new one, or undefined if the menu was closed
   * without choosing.
   */
  private async chooseScene(point?: Point): Promise<ObjectPath | null | undefined> {
    const { position, slide, source, stage } = this.editor;
    const scenes = slide === null ? [] : findThreeScenes(slide.objects);
    if (slide === null || scenes.length === 0) {
      return null;
    }
    await source.loadSources(scenes);
    const choices = (
      await Promise.all(
        scenes.map(async (scene, index) => {
          const path = getPathToScene(slide.objects, scene);
          const label = source.getVariableName(scene) ?? getSceneLabel(scene, index);
          return path !== null && (await this.canAddTo(scene)) ? [{ path, label }] : [];
        }),
      )
    ).flat();
    if (choices.length === 0) {
      return null;
    }
    const bounds = stage.element.getBoundingClientRect();
    const at = point ?? {
      clientX: bounds.left + bounds.width / 2,
      clientY: bounds.top + bounds.height / 2,
    };
    return new Promise((resolve) => {
      let choice: ObjectPath | null | undefined;
      showContextMenu(
        at,
        [
          ...choices.map(({ label, path }) => ({
            label: `Add to ${label}`,
            onChoose: () => (choice = { slideIndex: position.slideIndex, childIndices: path }),
          })),
          "separator" as const,
          { label: "Add in a new scene", onChoose: () => (choice = null) },
        ],
        () => resolve(choice),
      );
    });
  }

  /** Whether a scene's objects are listed in its own call, which models can be added to. */
  private async canAddTo(scene: ThreeSceneObject): Promise<boolean> {
    const { source } = this.editor;
    const location = source.getLocation(scene);
    if (location?.callee !== "ThreeScene") {
      return false;
    }
    const [call] = await source.loadComponentCalls([location]);
    const meshes = call?.options.find(({ path }) => path.length === 1 && path[0] === 0);
    // Without TypeScript, the code isn't known until the model is added
    return meshes?.text == null || meshes.text.startsWith("[");
  }

  /** Adds a model to a scene, or in a new one if there isn't a scene to add it to. */
  private async insertModel(
    name: string,
    upload: string | null,
    box: ModelBox,
    scenePath: ObjectPath | null,
  ): Promise<void> {
    const { edits, messages, session, source } = this.editor;
    // The presentation could have reloaded without loading
    if (session === null) {
      return;
    }
    if (scenePath === null) {
      // The scene fills the slide, so that its edges don't cut off anything that moves around in it
      const { size } = session.presentation;
      const placement = {
        x: Math.round(size.width / 2),
        y: Math.round(size.height / 2),
        width: size.width,
        height: size.height,
      };
      const model = getModelPlacement(box, NEW_SCENE_CAMERA, [0, 0, 0]);
      const floorY = box.min[1]! * model.scale + model.y;
      await this.insertion.insert((slide) =>
        api.addSceneWithModel({ slide, name, upload, placement, model, floorY }),
      );
      return;
    }
    // The scene is found again, since the presentation could have reloaded since it was chosen
    const scene = getObjectAtPath(session.presentation, scenePath);
    const location = isThreeScene(scene) ? source.getLocation(scene) : undefined;
    if (!isThreeScene(scene) || location === undefined) {
      messages.showNote("This scene’s objects can only be changed in its code.");
      return;
    }
    // It's placed where the camera looks, so that it's in view
    const model = getModelPlacement(box, scene, [scene.targetX, scene.targetY, scene.targetZ]);
    const count = scene.meshes.length;
    const [firstMesh] = scene.meshes;
    const meshIndex =
      (firstMesh === undefined ? 0 : getObjectChildren(scene).indexOf(firstMesh)) + count;
    await edits.send(() => api.addModelToScene({ scene: location.id, name, upload, model }), {
      isCorrect: ({ presentation }) => {
        const changed = getObjectAtPath(presentation, scenePath);
        return isThreeScene(changed) && changed.meshes.length === count + 1;
      },
      selection: [{ ...scenePath, childIndices: [...scenePath.childIndices, meshIndex] }],
    });
  }
}

/** Returns the indices of the objects down to a scene, which can be in groups. */
function getPathToScene(objects: readonly SlideObject[], scene: ThreeSceneObject): number[] | null {
  for (const [index, object] of objects.entries()) {
    if (object === scene) {
      return [index];
    }
    const path = getPathToScene(getObjectChildren(object), scene);
    if (path !== null) {
      return [index, ...path];
    }
  }
  return null;
}

/** Names a scene that doesn't have a variable, by its number and the models that it shows. */
function getSceneLabel(scene: ThreeSceneObject, index: number): string {
  const files = scene.meshes.flatMap((mesh) => {
    const src = (mesh as { src?: unknown }).src;
    return typeof src === "string" ? [src.split("/").at(-1)!] : [];
  });
  return files.length === 0 ? `Scene ${index + 1}` : `Scene ${index + 1} (${files.join(", ")})`;
}

/**
 * Returns where to put a model so that its middle is at a point in a scene, and how much to scale
 * it by so that it takes up a comfortable part of what the scene's camera sees.
 */
function getModelPlacement(
  box: ModelBox,
  camera: CameraView,
  [x, y, z]: readonly [number, number, number],
): ModelPlacement {
  const { cameraOrthographicHeight, targetX, targetY, targetZ } = camera;
  const distance = Math.hypot(
    camera.cameraX - targetX,
    camera.cameraY - targetY,
    camera.cameraZ - targetZ,
  );
  const viewHeight =
    camera.cameraType === "Orthographic" && cameraOrthographicHeight !== null
      ? cameraOrthographicHeight
      : 2 * distance * Math.tan((camera.cameraFov * Math.PI) / 360);
  const goalSize = (viewHeight || 5) * MODEL_VIEW_FRACTION;
  const size = Math.max(...box.min.map((value, index) => box.max[index]! - value), 1e-6);
  // Models that are already about the right size are left as they are
  const ratio = size / goalSize;
  const scale = ratio >= 0.4 && ratio <= 1.2 ? 1 : Number((1 / ratio).toPrecision(2));
  const [centerX, centerY, centerZ] = box.min.map((value, index) => (value + box.max[index]!) / 2);
  return {
    x: x - centerX! * scale,
    y: y - centerY! * scale,
    z: z - centerZ! * scale,
    scale,
  };
}
