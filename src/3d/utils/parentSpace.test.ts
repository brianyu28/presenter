import * as THREE from "three";

import { Animate } from "../../types/Animate";
import { SlideObject } from "../../types/SlideObject";
import { Update } from "../../types/Update";
import { updateObjectStateWithAnimation } from "../../utils/animate/updateObjectStateWithAnimation";
import { ThreeBox } from "../objects/ThreeBox";
import { ThreeMesh } from "../objects/ThreeMesh";
import { ThreeSphere } from "../objects/ThreeSphere";
import { setThreeModules } from "../renderers/renderedScenes";
import { ThreeModules } from "../types/ThreeModules";
import { getLocalMatrix, installParentSpace } from "./parentSpace";

beforeAll(() => {
  setThreeModules({ THREE, cloneModel: (model) => model.clone() } as ThreeModules);
  installParentSpace();
});

/** Where a mesh is in its scene, with everything that it's in. */
function getWorldPosition(mesh: ThreeMesh, state: Map<SlideObject, SlideObject>): number[] {
  const matrix = new THREE.Matrix4();
  for (let current: ThreeMesh | null = mesh; current !== null;) {
    const now = state.get(current) as ThreeMesh;
    matrix.premultiply(getLocalMatrix(THREE, now));
    current = now.parent as ThreeMesh | null;
  }
  const position = new THREE.Vector3().setFromMatrixPosition(matrix);
  return [position.x, position.y, position.z];
}

function getState(...objects: SlideObject[]): Map<SlideObject, SlideObject> {
  return new Map(objects.map((object) => [object, object]));
}

function expectClose(actual: number[], expected: number[]): void {
  actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index]!, 6));
}

describe("parentSpace", () => {
  test("a mesh stays where it is when it's given a parent partway through the parent's move", () => {
    const box = ThreeBox({ x: 0, rotationY: 90, scale: 2 });
    const ball = ThreeSphere({ x: 1, y: 0.5, z: 3 });
    const animations = [
      Animate(box, { x: 4 }, { duration: 1000, easing: (t) => t }),
      Update(ball, { parent: box }, { delay: 500 }),
    ];

    const before = getState(box, ball);
    updateObjectStateWithAnimation(before, animations, 499);
    const after = getState(box, ball);
    updateObjectStateWithAnimation(after, animations, 500);
    expect((after.get(ball) as ThreeMesh).parent).toBe(box);
    expectClose(getWorldPosition(ball, after), getWorldPosition(ball, before));

    // From then on, it moves with the box, which moves 2 more units
    const end = getState(box, ball);
    updateObjectStateWithAnimation(end, animations, null);
    expectClose(getWorldPosition(ball, end), [3, 0.5, 3]);
    // Its scale is measured from the box, which is twice as big
    expect((end.get(ball) as ThreeMesh).scale).toBeCloseTo(0.5, 6);
  });

  test("a mesh glides from where it is to a spot on its new parent", () => {
    const box = ThreeBox({ x: 4 });
    const ball = ThreeSphere({ x: 0 });
    const animation = Animate(
      ball,
      { parent: box, x: 0, y: 1, z: 0 },
      { duration: 1000, easing: (t) => t },
    );

    const start = getState(box, ball);
    updateObjectStateWithAnimation(start, animation, 0);
    expectClose(getWorldPosition(ball, start), [0, 0, 0]);

    const middle = getState(box, ball);
    updateObjectStateWithAnimation(middle, animation, 500);
    expectClose(getWorldPosition(ball, middle), [2, 0.5, 0]);

    const end = getState(box, ball);
    updateObjectStateWithAnimation(end, animation, null);
    expectClose(getWorldPosition(ball, end), [4, 1, 0]);
  });

  test("a mesh stays where it is when it's let go, after its parent has moved", () => {
    const box = ThreeBox({ x: 0 });
    const ball = ThreeSphere({ x: 0, y: 1, parent: box });
    const state = getState(box, ball);
    updateObjectStateWithAnimation(state, [
      Animate(box, { x: 3, rotationZ: 90 }, { duration: 1000 }),
      Update(ball, { parent: null }, { delay: 1000 }),
      Animate(box, { x: 10 }, { delay: 1000, duration: 1000 }),
    ]);
    expect((state.get(ball) as ThreeMesh).parent).toBeNull();
    expectClose(getWorldPosition(ball, state), [2, 0, 0]);
  });

  test("a mesh that's given a parent in an earlier build moves with it in later ones", () => {
    const box = ThreeBox({ x: 1 });
    const ball = ThreeSphere({ x: 2 });
    const state = getState(box, ball);
    updateObjectStateWithAnimation(state, Update(ball, { parent: box }));
    updateObjectStateWithAnimation(state, Animate(box, { x: 5 }));
    expectClose(getWorldPosition(ball, state), [6, 0, 0]);
  });
});
