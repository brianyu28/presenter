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

Add `--markdown` to write the slides in Markdown, in `src/slides.md`, instead of in TypeScript. Change how they look in `src/theme.ts`.

Add `--directory <name>` to name the presentation's directory and package yourself, instead of using one made from its name.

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

The library's peer dependencies are installed too, unless they're optional, so a library of 3D objects can list `three` as one. Files in the library's `starter` directory are added to the new presentation in place of the default starter files, which are `src/presentation.ts`, `src/size.ts`, and `src/slides/TitleSlide.ts`. A starter only gets the files it includes, so it can leave out any of these, but it needs a `src/presentation.ts` that exports `presentation`, since `src/main.ts` imports it. A starter can also replace other files, like `index.html`. A `package.json` in the starter is combined with the presentation's own instead of replacing it, so it only needs the scripts and dependencies it adds or changes. `{{ projectTitle }}` and `{{ projectName }}` are replaced with the presentation's title and name. The `starter` directory is optional, and without one the presentation gets the default starter files.

### Start a Presentation from Starter Files

A theme can also be only starter files, without a library for the presentation to depend on. Put them in a `starter` directory, and leave out the `package.json` next to it:

```
my-theme/
  starter/
    package.json
    src/
      presentation.ts
      slides/
        TitleSlide.ts
```

Then use the directory that contains `starter` as the theme:

```bash
npm create presenter my-presentation -- --theme ./my-theme
```

The files are copied in the same way as a library's starter files, and the presentation doesn't refer to the theme afterward, so it works on other computers. The `package.json` inside `starter` is optional, for any scripts and dependencies to add.

## Create a Workspace of Presentations

To keep a set of presentations together with a library that they share, create a workspace:

```bash
npm create presenter my-course -- --workspace
```

The workspace has a library in `common`, which shares its TypeScript source directly, and its `starter` directory has the starter files for new presentations. To create a presentation that uses `common`, run this from the workspace's directory:

```bash
npm run new "My Presentation"
```

Every package in the workspace is installed together, with a single lockfile. With pnpm and Bun, the versions of Presenter.js, Vite, and TypeScript are set once for the whole workspace, in its catalog. Every package's TypeScript settings come from `tsconfig.base.json`, and with `--prettier`, Prettier is set up once for the whole workspace.

From the workspace's directory, `npm run build` builds every presentation, and `npm run clean` deletes installed and built files to save space until the next `npm install`.

Any presentation or library that's created inside a workspace is added to it in the same way, so `--theme` can also start a presentation from another of the workspace's libraries.

### Share Images

To share an image between presentations, import it in the library:

```typescript
import { Image } from "presenter";
import logo from "../images/logo.svg";

export function Logo(props: Partial<Image> | null = null): Image {
  return Image({ imagePath: logo, width: 600, height: 600, ...props });
}
```

The image works when a presentation runs, is built, is exported, or is opened in the visual editor, without copying it into each presentation.
