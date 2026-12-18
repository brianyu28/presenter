import type * as ParentChanges from "./parentChanges";

/** Loads a separate copy of the module, as a bundler can when a page has two copies of Presenter.js. */
function loadCopy(): typeof ParentChanges {
  let copy: typeof ParentChanges | undefined;
  jest.isolateModules(() => {
    copy = jest.requireActual<typeof ParentChanges>("./parentChanges");
  });
  return copy!;
}

test("a handler set by one copy of Presenter.js is found by another", () => {
  const setter = loadCopy();
  const getter = loadCopy();
  expect(setter).not.toBe(getter);

  const handler = () => null;
  setter.setParentChangeHandler("TestMesh", handler);

  expect(getter.getParentChangeHandler("TestMesh")).toBe(handler);
});
