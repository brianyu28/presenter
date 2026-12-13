# Presenter.js

Presenter.js is a presentation tool for programmatically building animated visual slides.

[View Documentation](https://presenter.js.org)

## Get Started

Start a new project by creating a Presenter.js presentation:

```bash
npm create presenter
```

Or add Presenter.js to an existing project with `npm install presenter`.

## Presentation Structure

A presentation is a JavaScript object that includes an array of slides to render in order.

```typescript
export const presentation = Presentation({
  title: "Presentation",
  slides: [TitleSlide],
});
```

A slide specifies objects on the slide, plus any animations for those objects.

```typescript
import { Anchor, Slide, Text } from "presenter";
import { position } from "../size";

const title = Text("Welcome to Presenter.js!", {
  anchor: Anchor.CENTER,
  fontSize: 150,
  ...position(0.5, 0.5),
});

export const TitleSlide = Slide({
  objects: [title],
});
```

## Exporting

Presentations can be exported to images, PDF, PowerPoint, and speaker notes from a Node.js script. Exporting requires [skia-canvas](https://skia-canvas.org), which isn't installed by default:

```bash
npm install skia-canvas
```

PowerPoint exports also require [PptxGenJS](https://gitbrent.github.io/PptxGenJS/):

```bash
npm install skia-canvas pptxgenjs
```

```typescript
import { PDFRenderer } from "presenter/export";
import { presentation } from "./presentation";

const renderer = new PDFRenderer({ presentation, resourcePathPrefix: "public" });
await renderer.save("presentation.pdf");
```

## Development

This repository uses [pnpm](https://pnpm.io):

```bash
pnpm install
pnpm build
pnpm test
```

To build `create-presenter`, run `pnpm --filter create-presenter build`.

## Notes

This library is still in development and its API may change in the future.
