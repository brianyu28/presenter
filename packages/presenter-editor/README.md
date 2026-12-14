# Presenter Editor

A prototype of a visual editor for [Presenter.js](https://presenter.js.org) presentations. Select and drag objects, and edit their text and properties. Changes are saved to your presentation's source code.

## Usage

The editor isn't published yet, so build it first:

```bash
pnpm --filter presenter-editor build
```

Then run it on a presentation that uses Presenter.js 0.11 or later. Nothing needs to be added to the presentation.

```bash
node packages/presenter-editor/dist/cli.mjs path/to/presentation
```

- Click an object to select it, and drag it to move it. Hold Shift to move in a straight line.
- Double-click to select an object inside a group, and press Escape to go back out.
- Use the arrow keys to move between builds. If an animation has moved an object, dragging it changes the animation.
- Click on any code in the sidebar to open it in your code editor. Set `LAUNCH_EDITOR` to choose which one.
- Use ⌘Z and ⇧⌘Z to undo and redo. Anything else that has changed a file since is left alone.

If a value is shared or calculated, the editor asks how to change it. Code in shared libraries, and positions that are calculated in loops, can't be changed from the editor.

## How it works

- `src/server` runs a presentation's own version of Vite with a plugin that traces its code. `SourceModules` wraps each function call so that when an object is created, the calls that led to it are known. `inspectSite` describes a call's arguments, and `SourceEditor` changes them.
- `src/runtime` runs in the presentation's page before its code does. It collects what the traced code reports, and how each object is drawn.
- `src/client` is the editor's page, which shows the presentation in a frame. `hitTesting` finds objects by drawing each one on its own, and `planEdit` works out which code to change for a property to have a new value.

After each edit, the editor checks that the object changed as expected once the presentation reloads, and undoes the edit if it didn't.
