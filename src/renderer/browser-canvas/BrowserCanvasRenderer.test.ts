import { Rectangle } from "../../objects/Rectangle";
import { MatchTransition } from "../../transitions/MatchTransition";
import { Animate } from "../../types/Animate";
import { Presentation } from "../../types/Presentation";
import { Slide } from "../../types/Slide";
import { BrowserCanvasRenderer } from "./BrowserCanvasRenderer";

function createRenderer({ autoPlayFirstBuild = false, ...props }: Partial<Slide> = {}) {
  const rectangle = Rectangle();
  const animatedSlide = Slide({
    objects: [rectangle],
    animations: [Animate(rectangle, { x: 100 }, 1000)],
    autoPlayFirstBuild,
    ...props,
  });
  const renderer = new BrowserCanvasRenderer({
    presentation: Presentation({ slides: [animatedSlide, animatedSlide] }),
    element: document.createElement("div"),
  });
  const renderSlide = jest.spyOn(renderer, "renderSlide");
  return { renderer, renderSlide };
}

describe("BrowserCanvasRenderer", () => {
  let runFrame: (time: number) => void;

  beforeEach(() => {
    localStorage.clear();

    const callbacks = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    jest.spyOn(performance, "now").mockReturnValue(0);
    jest.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      callbacks.set(nextId, callback);
      return nextId++;
    });
    jest.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      callbacks.delete(id);
    });
    runFrame = (time) => {
      const pending = Array.from(callbacks.values());
      callbacks.clear();
      pending.forEach((callback) => callback(time));
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test("jumping to another slide stops a running animation", () => {
    const { renderer } = createRenderer();
    renderer.next();
    runFrame(500);
    renderer.renderSlide(1);
    runFrame(600);
    expect(renderer.state.slideIndex).toBe(1);
    expect(renderer.state.buildIndex).toBe(0);
  });

  test("advancing during the final animation skips to its end", () => {
    const { renderer, renderSlide } = createRenderer();
    renderer.renderSlide(1);
    renderer.next();
    runFrame(500);
    renderer.next();
    expect(renderSlide).toHaveBeenLastCalledWith(1, 1);
  });

  test("advancing twice before the next frame moves forward two builds", () => {
    const { renderer } = createRenderer();
    renderer.next();
    renderer.next();
    expect(renderer.state.slideIndex).toBe(1);
  });

  test("advancing to a slide can play its first build", () => {
    const { renderer, renderSlide } = createRenderer({ autoPlayFirstBuild: true });
    renderer.renderSlide(0, 1);
    renderer.next();
    runFrame(500);
    expect(renderSlide).toHaveBeenLastCalledWith(1, 1, 500);
    runFrame(1000);
    expect(renderSlide).toHaveBeenLastCalledWith(1, 1, null);

    // Going back stops at the slide's starting state
    renderer.previous();
    expect(renderSlide).toHaveBeenLastCalledWith(1, 0);
  });

  test("advancing plays a slide's transition, then its first build", () => {
    const { renderer, renderSlide } = createRenderer({
      autoPlayFirstBuild: true,
      transition: MatchTransition({ duration: 1000 }),
    });
    renderer.renderSlide(0, 1);
    renderer.next();
    expect(renderSlide).toHaveBeenLastCalledWith(1, 0, 0);
    runFrame(500);
    expect(renderSlide).toHaveBeenLastCalledWith(1, 0, 500);
    runFrame(1000);
    expect(renderSlide).toHaveBeenLastCalledWith(1, 1, 0);

    // Going back is instant
    renderer.previous();
    renderer.previous();
    expect(renderSlide).toHaveBeenLastCalledWith(0, 1);
  });

  test("advancing during a transition moves on to the first build", () => {
    const { renderer, renderSlide } = createRenderer({ transition: MatchTransition() });
    renderer.renderSlide(0, 1);
    renderer.next();
    runFrame(500);
    renderer.next();
    expect(renderSlide).toHaveBeenLastCalledWith(1, 1, 0);
  });

  test("advancing while the screen is black only shows the slide again", () => {
    const { renderer } = createRenderer();
    renderer.state.container = document.createElement("div");
    renderer.setBlank(true);
    renderer.next();
    expect([renderer.isBlank, renderer.state.buildIndex]).toEqual([false, 0]);
    renderer.next();
    expect(renderer.state.buildIndex).toBe(1);
  });

  test("a build waits while the screen is black", () => {
    const { renderer, renderSlide } = createRenderer();
    renderer.state.container = document.createElement("div");
    renderer.next();
    runFrame(300);
    renderer.setBlank(true);
    runFrame(5000);
    renderer.setBlank(false);
    runFrame(5100);
    expect(renderSlide).toHaveBeenLastCalledWith(0, 1, 400);
  });
});
