import type pptxgen from "pptxgenjs";

/** Returns a PowerPoint slide where everything that's added has a link, unless it has its own. */
export function linkSlide(slide: pptxgen.Slide, link: pptxgen.HyperlinkProps): pptxgen.Slide {
  const linkedSlide = Object.create(slide) as pptxgen.Slide;
  return Object.assign(linkedSlide, {
    addImage: (options: pptxgen.ImageProps) => {
      // Unlike other addresses, `pptxgenjs` doesn't escape those of images
      const url = link.url?.replace(/[&"<>]/g, (character) => `&#${character.charCodeAt(0)};`);
      const hyperlink = url === undefined ? { ...link } : { ...link, url };
      return slide.addImage({ hyperlink, ...options });
    },
    addShape: (shape: pptxgen.ShapeType, options?: pptxgen.ShapeProps) =>
      slide.addShape(shape, { hyperlink: { ...link }, ...options }),
    addText: (text: string | pptxgen.TextProps[], options: pptxgen.TextPropsOptions = {}) => {
      if (typeof text === "string") {
        return slide.addText(text, options);
      }
      // A text box only gets its link from its text, which has to share the same object
      const hyperlink = { ...link };
      const linkedText = text.map((run) => ({ ...run, options: { hyperlink, ...run.options } }));
      const isShared = linkedText.some((run) => run.options.hyperlink === hyperlink);
      const isBox = options.shape !== undefined && isShared;
      return slide.addText(linkedText, isBox ? { ...options, hyperlink } : options);
    },
  });
}
