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

## Markdown Slides

Slides can also be written in Markdown. Import a Markdown file to get an array of its slides, which can go next to slides written in TypeScript:

```typescript
import slides from "./slides.md";

export const presentation = Presentation({
  title: "Presentation",
  slides: [TitleSlide, ...slides],
});
```

This needs `presenter()` from `presenter/vite` in `vite.config.ts` and `"presenter/client"` in the `types` of `tsconfig.json`, which new presentations have already. To start one that's only Markdown, run `npm create presenter my-presentation -- --markdown`.

<!-- prettier-ignore -->
````markdown
---
layout: title
---

# Hello, world!

---

# A second slide

- First
- Second
- Third
````

Markdown slides support custom themes and layouts.

## Code and Terminals

[`presenter-code`](https://github.com/brianyu28/presenter/tree/main/packages/presenter-code) adds syntax-highlighted code and terminals that can be typed, changed, and focused on.

## Exporting

Presentations can be exported as a PDF, PowerPoint file, images, video frames, a video, or speaker notes. From a presentation's directory, run one of:

```bash
npx presenter export pdf
npx presenter export powerpoint
npx presenter export images
npx presenter export frames
npx presenter export video
npx presenter export notes
```

Presentations made with `npm create presenter` also have these as scripts, such as `npm run export:pdf`. Run `npx presenter --help` for a list of options.

Exporting requires [skia-canvas](https://skia-canvas.org), which isn't installed by default, and PowerPoint exports also require [PptxGenJS](https://gitbrent.github.io/PptxGenJS/):

```bash
npm install skia-canvas pptxgenjs
```

Change the defaults by adding a `presenter.config.ts` file:

```typescript
import type { ExportConfig } from "presenter/export";

export default {
  author: "Your Name",
  outputDirectory: "~/Downloads",
} satisfies ExportConfig;
```

3D scenes are drawn using Chrome, which needs to be installed. If it isn't found, set `CHROME_PATH` to its location. For more control over an export, use the renderers from `presenter/export` in a script of your own.

### Videos and frames

`frames` saves an image of every frame, and `video` saves them as an MP4 with the presentation's soundtrack. Videos require [ffmpeg](https://ffmpeg.org), or set `FFMPEG_PATH` to its location.

Slides with a `duration`, or presentations with a `soundtrack`, play in real time. Otherwise, `--hold` sets how many frames to stay on each build.

```bash
npx presenter export video --width 1920 --fps 29.97
npx presenter export frames --slides 2,5-7
npx presenter export video --from 1:30 --to 2:00
```

## Development

This repository uses [pnpm](https://pnpm.io):

```bash
pnpm install
pnpm build
pnpm test
```

To build another package, like `create-presenter`, run `pnpm --filter create-presenter build`.

## Notes

This library is still in development and its API may change in the future.
