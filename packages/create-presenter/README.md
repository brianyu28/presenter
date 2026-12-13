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

## Create a Presenter.js Library

To share objects and styles between presentations, create a library by running

```bash
npm create presenter my-library -- --lib
```

With other package managers, leave out the extra `--`, as in `pnpm create presenter my-library --lib`.
