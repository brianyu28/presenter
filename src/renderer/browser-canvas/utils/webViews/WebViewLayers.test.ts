/** @jest-environment jsdom */
import { WebView, WebViewContext } from "../../../../objects/WebView";
import { Color } from "../../../../types/Color";
import { Presentation } from "../../../../types/Presentation";
import { UnifiedCanvasContext } from "../../types/UnifiedCanvasContext";
import { WebViewLayers } from "./WebViewLayers";

const canvas = document.createElement("canvas");
const ctx = {
  context: { canvas, getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) },
} as unknown as UnifiedCanvasContext;

function createView(name: string, log: string[], key: string | null = null) {
  return WebView({
    key,
    mount: (_: HTMLElement, { onBuild }: WebViewContext) => {
      onBuild((buildIndex, slideIndex) => log.push(`${name} ${slideIndex}:${buildIndex}`));
      return () => log.push(`${name} stopped`);
    },
  });
}

function createLayers() {
  const actions = { focus: jest.fn(), next: jest.fn(), previous: jest.fn(), goTo: jest.fn() };
  const layers = new WebViewLayers(canvas, Presentation({ title: "Test", slides: [] }), actions);
  const draw = (slideIndex: number, buildIndex: number, views: WebView[]) => {
    layers.startFrame({ slideIndex, buildIndex }, Color.WHITE);
    for (const object of views) {
      layers.show({ ctx, drawnBy: undefined, object, opacity: 1, originalObject: object });
    }
    layers.endFrame();
  };
  return { draw, layers };
}

describe("WebViewLayers", () => {
  it("tells web views about each build once, and stops them when their slide goes away", () => {
    const log: string[] = [];
    const { draw } = createLayers();
    const view = createView("page", log);
    draw(0, 0, [view]);
    draw(0, 1, [view]);
    draw(0, 1, [view]);
    draw(1, 0, []);
    expect(log).toEqual(["page 0:0", "page 0:1", "page stopped"]);
  });

  it("keeps a web view running when the next slide has one with the same key", () => {
    const log: string[] = [];
    const { draw, layers } = createLayers();
    draw(0, 0, [createView("first", log, "shared"), createView("other", log)]);
    draw(1, 0, [createView("second", log, "shared")]);
    layers.destroy();
    expect(log).toEqual(["first 0:0", "other 0:0", "other stopped", "first 1:0", "first stopped"]);
  });

  it("leaves pictures of slides to be drawn without live HTML", () => {
    const { layers } = createLayers();
    const view = WebView({ url: "/page.html" });
    const picture = {
      context: { canvas: document.createElement("canvas") },
    } as unknown as UnifiedCanvasContext;
    const args = { drawnBy: undefined, object: view, opacity: 1, originalObject: view };
    expect(layers.show({ ...args, ctx: picture })).toBe(false);
  });
});
