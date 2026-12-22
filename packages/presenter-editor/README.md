# Presenter Editor

A visual editor for [Presenter.js](https://presenter.js.org) presentations. Add slides and objects, move and resize them, and animate them. Every change is saved to your presentation's source code.

## Get Started

From a presentation's directory, for a presentation that uses Presenter.js 0.13 or later:

```bash
npx presenter-editor
```

Or install it with the presentation, and open it with `npx presenter edit`:

```bash
npm install --save-dev presenter-editor
```

The editor uses the presentation's own copies of Presenter.js, Vite, and TypeScript. To open it in [Presenter Browser](https://github.com/brianyu28/presenter/tree/main/packages/presenter-browser), run it with `BROWSER=Presenter`.

## Editing

- Click an object to select it, then drag it, resize it, or change its options in the sidebar. Double-click text to edit it on the slide.
- Use the toolbar to add slides, text, shapes, images, and components. Components are found from their types, so nothing needs to be registered.
- The timeline below the slide has the slide's builds. Select an object and choose + to animate it, and drag animations to change their timing and order.
- In presentations that use `presenter/3d`, drop a .glb file onto a slide to add a model, or choose one from the 3D models menu. Click a mesh in a scene to select it, double-click to go into a model's parts, and drag the arrows, rings, and square to move, turn, and scale it. With a scene selected, drag its empty space to orbit the camera, Shift-drag to pan, and Option-drag to move closer.
- Choose a slide's transition below its notes, and the one that every slide uses in the presentation options. Objects with the same key on two slides move from one to the next. Play the slide's Start to see its transition.
- Drop an audio file onto a slide to make it the presentation's soundtrack. The timeline then shows the audio, and slides and animations are timed to it: drag a slide's end to change its duration, press M to add a marker, drag across the audio to choose a part to play, and press K to change the selected object at the playhead. Markers are saved in `presenter-editor.json`.
- The Code tab shows the code for what's selected, which you can edit there, with Vim's keys if you choose them in the settings.

Edits change as little else as possible. Code from a library outside of your presentation is locked until you choose "Edit shared code".

## Asking for Changes

Choose an agent (Claude Code or Codex) in the settings, and then describe a change you'd like to make to a slide. Either one signs in with its own account, like a Claude account or a ChatGPT account, or with an Anthropic or OpenAI API key.
The agent is told which slide, build, and object you're looking at, and each request can be undone as one step.

Either agent can look at the slides as the editor draws them, so presentations don't need `skia-canvas`. Only one conversation runs at a time.

API keys are kept in your system's keychain or keyring, and Codex only keeps one in memory while it runs, so it doesn't replace how you signed in to it. Conversations are saved in `~/.local/state/presenter-editor`.

## Settings

Press ⌘, to open the settings. Settings for every presentation are saved in `~/.config/presenter-editor/settings.json`, and settings for one presentation in its `presenter-editor.json`.

## Development

To run a copy that's built from this repository:

```bash
pnpm --filter presenter-editor build
node packages/presenter-editor/dist/cli.mjs path/to/presentation
```

## Architecture

The editor is a Vite plugin and a page that talk through the API in `src/shared/protocol.ts`:

- **Tracing:** the server runs the presentation's own Vite. `SourceModules` uses Babel to wrap the presentation's function calls, and `src/runtime`, which runs in the page first, records which calls created each object. `traceProperties` then follows a property back through those calls, constants, spreads, and parameters to every place in the code that could change it.
- **Editing:** the page, in `src/client`, decides which of those places to change (`edits/planEdit`) and asks the server to make the change. `SourceEditor` rewrites the code, checks that it still parses, formats it with the presentation's Prettier, and writes all of a change's files or none. Once the presentation reloads, the page checks that the object changed as expected, and undoes the edit if it didn't.
- **One edit at a time:** every change to the code goes through `EditQueue`, since each one reloads the presentation. `EditHistory` keeps undo and redo.
- **Components:** `ComponentCatalog` finds components and their options from their types, with the presentation's own TypeScript.
- **Agents:** `AgentRunner` runs Claude Code or Codex as a command, and talks to it in lines of JSON: Claude Code's stream JSON, or Codex's app server. Each agent says how to sandbox it, and the runner compares files from before and after each run so that it can be undone. Agents see slides through a tool that the page draws (`SlidePictures`), which they reach through the editor's MCP server.
