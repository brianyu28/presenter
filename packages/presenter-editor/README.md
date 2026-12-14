# Presenter Editor

A prototype of a visual editor for [Presenter.js](https://presenter.js.org) presentations. Add slides and objects, including components from your own libraries, and then move, resize, and configure them. Changes are saved to your presentation's source code.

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
- Drag the handles around an object to resize it. Hold Shift to keep a rectangle's proportions, or to ignore an image's.
- Double-click to select an object inside a group, and press Escape to go back out. Double-click text to edit it.
- Use the arrow keys to move the selected object, or hold Shift to move it further. If nothing is selected, they move between builds. If an animation has moved an object, dragging it changes the animation.
- Click on any code in the sidebar to open it in your code editor. Set `LAUNCH_EDITOR` to choose which one.
- Use ⌘Z and ⇧⌘Z to undo and redo. Anything else that has changed a file since is left alone.

Edits are made straight away, and change as little else as possible:

- Calculated values keep their calculation, so dragging an object at `LEFT` changes its code to `LEFT + 40`.
- If the value comes from a shared constant, a note offers to change the constant everywhere instead.
- Objects that are created by the same code, such as in a loop, all change together.

### Slides and objects

- Use the toolbar to add a slide, text, a shape, an image, or a component. You can also drop an image onto the slide, which copies it into `public`.
- Drag slides in the list to reorder them.
- Press ⌘D to duplicate and Delete to remove the selected object, or the current slide if nothing is selected. Delete only removes a slide if you clicked on it in the list.
- Select a component to see its options. Options that aren't set show their default values.

Components are found from their types, so nothing needs to be registered. Any function that a library exports is included if it returns an object, a slide, or something with a `group`. The library has to depend on Presenter.js. If a library has its own version of something in the toolbar, like `Text`, the toolbar uses it.

A new slide gets its own file in the same folder as your other slides. Removing a slide from the presentation doesn't delete its file.

The editor can't add builds or animations yet. Those still need to be written in code, as do options that are lists or functions.

### Templates

Anything that comes from a library outside of your presentation, like a title slide or a border, is locked. Choose "Edit template" to change it. The library has to be in the same Git repository as your presentation. The editor says how many presentations use the code that changed, but it only checks that your own presentation still looks right, so check the others yourself.

## How it works

- `src/server` runs a presentation's own version of Vite with a plugin that traces its code. `SourceModules` wraps each function call so that when an object is created, the calls that led to it are known. `traceProperties` follows a property back through those calls, including any constants, spreads, and parameters, to find everywhere that it could be changed. `SourceEditor` makes the changes, and `SourceFiles` decides which files can be changed.
- `src/runtime` runs in the presentation's page before its code does. It collects what the traced code reports, and how each object is drawn.
- `ComponentCatalog` uses the presentation's own version of TypeScript to find components and their options. `SlideEditor` writes the code for adding, removing, and reordering, and formats it with the presentation's version of Prettier if the file was already formatted.
- `src/client` is the editor's page, which shows the presentation in a frame. `hitTesting` finds objects by drawing each one on its own, and `planEdit` works out which of the places that a property could be changed to use.

After each edit, the editor checks that the object changed as expected once the presentation reloads, and undoes the edit if it didn't.
