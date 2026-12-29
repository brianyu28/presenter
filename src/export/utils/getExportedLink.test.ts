import { Rectangle } from "../../objects/Rectangle";
import { Animate } from "../../types/Animate";
import { Presentation } from "../../types/Presentation";
import { Slide } from "../../types/Slide";
import { getExportedLink } from "./getExportedLink";

describe("getExportedLink", () => {
  const bar = Rectangle({ width: 100, height: 100 });
  const presentation = Presentation({
    title: "Test",
    slides: [
      Slide({
        title: "Key results",
        objects: [bar],
        animations: [Animate(bar, { x: 10 }), Animate(bar, { x: 20 })],
        isStartKey: true,
      }),
      Slide({ title: "End", objects: [] }),
    ],
  });

  it("finds the page that a slide or build is on", () => {
    expect(getExportedLink({ slide: "Key results" }, presentation)).toEqual({ page: 0 });
    // The first build isn't exported, so it's the page after it
    expect(getExportedLink({ slide: "key-results", build: 1 }, presentation)).toEqual({ page: 1 });
    expect(getExportedLink({ slide: 1 }, presentation)).toEqual({ page: 2 });
    expect(getExportedLink({ slide: "Missing" }, presentation)).toBeNull();
  });

  it("only has web addresses that work outside of the presentation's website", () => {
    const url = "https://example.com/?a=1&b=2";
    expect(getExportedLink(url, presentation)).toEqual({ url });
    expect(getExportedLink("/report.pdf", presentation)).toBeNull();
    expect(getExportedLink("javascript:alert(1)", presentation)).toBeNull();
  });
});
