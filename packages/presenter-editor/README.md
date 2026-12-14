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
- Use the arrow keys to move the selected object, or hold Shift to move it further. If nothing is selected, they move between builds.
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

Options that are lists or functions still need to be written in code.

### Animations

The timeline below the slide has the slide's builds, and everything that happens in the current one.

- Select an object and choose "+ Build" to animate it in a new build, or "+ Add to this build" to animate it along with the rest of the current one. Components also list their own animations, like a graph's `showBars`.
- Add a pause to make whatever comes after it wait.
- Drag a bar to delay an animation, or drag its right edge to change how long it takes. The sidebar has exact times, the easing, and whether whatever comes next waits for it to finish.
- Drag builds, or parts of a build, to reorder them. Drag part of a build onto another build to move it there, or onto "+ Build" to give it a build of its own.
- Press Space to play the current build, or drag along the ruler to step through it.
- Drag the top edge of the timeline to resize it, or choose "Hide" to make room for the slide.
- Press Delete to remove the build or the part of one that you last clicked on.

While an animation that says what it changes is selected, the object's outline is purple, and moving or changing the object changes where the animation ends up. Choose "Change the slide itself" to change the object from the start instead. Changing an object that the current build doesn't animate also changes it from the start, with a note that offers to animate it.

Objects that fade or draw in are hidden until they do, and are shown again if you remove the animation. Animations that the same code creates are one row, and move together. If a function creates a slide's builds, then only their timing can be changed here.

### Asking for changes

If you have [Claude Code](https://code.claude.com) installed, you can describe a change in the box below the slide. The editor runs your own copy of the `claude` command in the presentation's folder, so it uses the account that you've signed in to and counts toward its usage. The editor never sees how you sign in, and without Claude Code the box isn't there.

- Claude Code is told which slide, build, and object you're looking at, and gets a picture of the slide.
- The slide updates as files are saved. Afterwards, the editor goes to the first build that changed and plays it.
- Each request is undone as one step. If you edit the presentation's files some other way while it's working, that's undone along with it.
- Each message from below the slide starts a conversation, which opens in the sidebar. Reply there to continue it. Only one can make changes at a time, and they're forgotten when the editor's page closes.
- The models and effort levels to choose from are whatever your version of Claude Code says it has.

It can read and edit files in your presentation, and read your libraries, which it can only change while "Edit template" is on. It can't change Git's files, installed packages, or Vite's config. Your own Claude Code settings still apply, apart from MCP servers.

It can also run commands in [Claude Code's sandbox](https://code.claude.com/docs/en/sandboxing), where they can't use the network or change files outside of the presentation. They let it check types, and render slides to look at them if the presentation has `skia-canvas`. You can turn this off in the settings. The sandbox needs macOS, or Linux with `bubblewrap` and `socat` installed. Anywhere else, Claude Code only reads and edits files.

If you haven't installed the Presenter.js skill, the editor downloads the one that's published at presenter.js.org the first time that it's needed, and keeps it in `~/.cache/presenter-editor`.

### Settings

Choose "Settings" to change what keys send a message, whether builds play when you go to them, and which agent to use and how to run it. Claude Code is the only agent so far. Settings can be for every presentation, which are saved in `~/.config/presenter-editor/settings.json`, or only one, which are saved in its `presenter-editor.json` and used instead.

```json
{
  "playBuilds": true,
  "sendKey": "shift+enter",
  "agent": "claude-code",
  "agents": {
    "claude-code": {
      "configDirectory": "~/.claude-work",
      "model": "opus",
      "effort": "high",
      "canRunCommands": false
    }
  }
}
```

`configDirectory` is for using a different Claude Code profile, and does the same thing as `CLAUDE_CONFIG_DIR`. Conversations that have already started keep the profile that they started with.

### Templates

Anything that comes from a library outside of your presentation, like a title slide or a border, is locked. Choose "Edit template" to change it. The library has to be in the same Git repository as your presentation. The editor says how many presentations use the code that changed, but it only checks that your own presentation still looks right, so check the others yourself.

## How it works

- `src/server` runs a presentation's own version of Vite with a plugin that traces its code. `SourceModules` wraps each function call so that when an object is created, the calls that led to it are known. `traceProperties` follows a property back through those calls, including any constants, spreads, and parameters, to find everywhere that it could be changed. `SourceEditor` makes the changes, and `SourceFiles` decides which files can be changed.
- `src/runtime` runs in the presentation's page before its code does. It collects what the traced code reports, and how each object is drawn.
- `ComponentCatalog` uses the presentation's own version of TypeScript to find components and their options. `SlideEditor` and `AnimationEditor` write the code for adding, removing, and reordering, which is formatted with the presentation's version of Prettier if the file was already formatted.
- `AgentRunner` runs coding agents, and compares files from before and after so that their changes can be undone. Each agent only has to say how to run its command and what the JSON that it prints means, as in `claudeCode`, so that others can be added. `SkillStore` downloads the guide to Presenter.js for them.
- `src/client` is the editor's page, which shows the presentation in a frame. `hitTesting` finds objects by drawing each one on its own, and `planEdit` works out which of the places that a property could be changed to use.

After each edit, the editor checks that the object changed as expected once the presentation reloads, and undoes the edit if it didn't.
