# `create-presenter`

`create-presenter` is a utility for setting up a Presenter.js presentation.

## Create a Presenter.js Presentation

To create a new presentation, run

```bash
npm create presenter
```

Or include the presentation's name to skip the prompt:

```bash
npm create presenter my-presentation
```

You can also use `pnpm create presenter`, `yarn create presenter`, or `bun create presenter`. Your project will be set up with whichever package manager you use.

Add `--prettier` to set up [Prettier](https://prettier.io) for formatting code.

With npm, options need an extra `--` before them, as in `npm create presenter my-presentation -- --prettier`. Other package managers don't need it.

The presentation has scripts to run it (`npm run serve`), export it, and open it in the [visual editor](https://www.npmjs.com/package/presenter-editor) (`npm run editor`). The editor isn't installed with the presentation: the first time you open it, it's downloaded once for all of your presentations, and after that it updates itself when there's a new version.

## Create a Presenter.js Library

To share themes, objects, and slides between presentations, create a library by running

```bash
npm create presenter my-library -- --lib
```

Export anything you'd like to share from `src/index.ts`. Run `npm run build` to build the library, or `npm run watch` to build it again whenever it changes.

If the library is only for your own presentations, add `--source` to share its TypeScript source directly:

```bash
npm create presenter my-library -- --lib --source
```

There's no need to build the library, so changes are available right away. However, it can only be used in projects that compile TypeScript from their dependencies, such as those made with `create-presenter`.

### Use a Library in a Presentation

Install a library from its directory:

```bash
cd my-presentation
npm install ../my-library
```

Then import from it by name:

```typescript
import { TitleText } from "my-library";
```

The library is linked rather than copied, so the presentation reloads whenever the library changes. Unless the library was created with `--source`, keep `npm run watch` running in the library's directory.

### Start a Presentation from a Library

To create a presentation that already uses a library, include the library as its theme. This can be a local directory or the name of a published package:

```bash
npm create presenter my-presentation -- --theme ./my-library
npm create presenter my-presentation -- --theme @scope/my-library
```

The library's peer dependencies are installed too, unless they're optional, so a library of 3D objects can list `three` as one. Files in the library's `starter` directory are added to the new presentation in place of the default starter files, which are `src/presentation.ts`, `src/size.ts`, and `src/slides/TitleSlide.ts`. A starter only gets the files it includes, so it can leave out any of these, but it needs a `src/presentation.ts` that exports `presentation`, since `src/main.ts` imports it. A starter can also replace other files, like `index.html`. `{{ projectTitle }}` and `{{ projectName }}` are replaced with the presentation's title and name. The `starter` directory is optional, and without one the presentation gets the default starter files.
