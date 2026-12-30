[![Presenter.js: Build animated slides with code](https://presenter.js.org/img/presenter-social-card.png)](https://presenter.js.org)

<h1 align="center">Presenter.js</h1>

<p align="center">
  A presentation tool for programmatically building animated slides.
</p>

<p align="center">
  <a href="https://presenter.js.org">Website</a> ·
  <a href="https://presenter.js.org/tutorial/start">Tutorial</a> ·
  <a href="https://presenter.js.org/docs/">Reference</a> ·
  <a href="mailto:brian@brianyu.me">Contact</a>
</p>

## Get Started

Start a new project by creating a Presenter.js presentation:

```bash
npm create presenter
```

Then, from the presentation's directory, run `npm run serve` to view the presentation, or `npm run editor` to open it in the visual editor. The presentation reloads automatically when its source files change.

Or add Presenter.js to an existing project with `npm install presenter`.

## Features

Presenter.js presentations support:

- **Objects**: render text, shapes, lines, paths, charts, tables, equations, images, videos, 3D scenes, and more.
- **Animations**: animate object properties with control over sequencing, timing, easing, and interpolation.
- **Layouts**: organize objects into groups, grids, rows, stacks, and custom layouts.
- **Interactivity**: add buttons, sliders, links, and other interactive elements that power slide content.
- **Audience Participation**: collect audience responses with polls, Q&A, and reactions integrated live into slides.
- **Extensibility**: create custom objects, layouts, and animations programmatically.
- **Presenter Tools**: run presentations with a presenter view and an optional mobile device remote control.
- **Visual Editor**: use a graphical browser-based editor to create and edit slides visually.
- **Export**: export Presenter.js presentations to PDF, PowerPoint, and other formats.

## Presentation Structure

A presentation is a JavaScript object that includes an array of slides to render in order.

```typescript
import { Presentation } from "presenter";

export const presentation = Presentation({
  title: "Presentation",
  slides: [TitleSlide, SecondSlide, ThirdSlide],
});
```

A slide specifies objects on the slide, plus any animations for those objects.

```typescript
import { FontWeight, Slide, Text } from "presenter";

const title = Text("My Presentation", {
  fontSize: 200,
  fontWeight: FontWeight.BOLD,
  x: 200,
  y: 1000,
});

export const TitleSlide = Slide({
  objects: [title],
});
```

## Markdown Slides

Slides can also be written in Markdown. To create a new presentation with a Markdown slides template, run `npm create presenter -- --markdown`.

Each Markdown file is treated as a list of slides separated by `---`.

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

## Exporting

Presentations can be exported to PDFs, PowerPoint files, images, video frames, videos, or speaker notes. From a presentation's directory, run one of:

```bash
npx presenter export pdf
npx presenter export powerpoint
npx presenter export images
npx presenter export frames
npx presenter export video
npx presenter export notes
```

Exporting requires installing [skia-canvas](https://skia-canvas.org), and PowerPoint exports also require [PptxGenJS](https://gitbrent.github.io/PptxGenJS/):

```bash
npm install skia-canvas pptxgenjs
```

Video exports also require [ffmpeg](https://ffmpeg.org). 3D scenes are drawn using Google Chrome, which needs to be installed. If it isn't found, set `CHROME_PATH` to its location.

## Development

This repository uses [pnpm](https://pnpm.io):

```bash
pnpm install
pnpm build
pnpm test
```

To build another package, like `create-presenter`, run `pnpm --filter create-presenter build`.

## Status

This library is still in development and its API may change in the future.

## License

LGPL-2.1-or-later
