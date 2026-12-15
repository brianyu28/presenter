# Presenter Editor

A visual editor for [Presenter.js](https://presenter.js.org) presentations. Add slides and objects, including components from your own libraries, and then move, resize, and configure them. Changes are saved to your presentation's source code.

## Usage

Run it in a presentation's directory, for a presentation that uses Presenter.js 0.11 or later. If the presentation's Presenter.js is newer than the editor was made for, it says so when it starts. Nothing needs to be installed first:

```bash
npx presenter-editor
```

To keep a version of the editor with the presentation, install it as a development dependency. Then `presenter edit`, from Presenter.js 0.12 or later, opens the project's own copy:

```bash
npm install --save-dev presenter-editor
npx presenter edit
```

The editor is a package of its own, so presentations that aren't edited don't install it. It uses the presentation's own copies of Presenter.js, Vite, and TypeScript, and doesn't depend on anything else, so it's quick to install.

To open the editor in [Presenter Browser](https://github.com/brianyu28/presenter/tree/main/packages/presenter-browser) on macOS or Linux, run it with `BROWSER=Presenter`, as in `BROWSER=Presenter npx presenter-editor`. To always do this from a presentation's `editor` script, add `BROWSER=Presenter ` to the start of the script in `package.json`.

To run a copy that's built from this repository instead:

```bash
pnpm --filter presenter-editor build
node packages/presenter-editor/dist/cli.mjs path/to/presentation
```

In the editor:

- Click an object to select it, and drag it to move it. Hold Shift to move in a straight line, or Option to drag a copy. Objects snap to the slide's edges and center and to each other, unless you hold ⌘, and show how far they are from what's next to them.
- Shift-click to select more objects next to each other, and drag them together or line them up from the sidebar. Press ⌘A to select everything on the slide.
- Drag the handles around an object to resize it. Hold Shift to keep a rectangle's proportions, or to ignore an image's.
- Double-click to select an object inside a group, and press Escape to go back out. Double-click text to edit it on the slide, where you can make parts of it bold, italic, a different color or size, or a superscript or subscript. Text that's styled that way is written with `TextUnit`, and keeps any code it already had, like `Theme.Color.RED`.
- Use the arrow keys to move the selected object, or hold Shift to move it further. If nothing is selected, they move between builds.
- Click on any code in the sidebar to open it in your code editor. Set `LAUNCH_EDITOR` to choose which one.
- Drag the label of a number in the sidebar sideways to change it. Hold Shift to change it faster, or Option to change it slower.
- Press ⌘C, ⌘X, and ⌘V to copy, cut, and paste objects, including onto other slides. Pasting adds any imports that the object needs, and the objects in a group get their own copies. An object that uses constants from its own file can only be pasted in that file.
- Press ⌘G to put the selected objects in a group, and ⇧⌘G to put a group's objects back in its place. Ungrouping removes the group's own options and animations, after asking, so what was in it may move.
- Press ⌘= and ⌘- to zoom, or ⌘0 to fit the slide.
- Use the View menu, or press [ and ], to hide the slides and the sidebar. Press ? to see every shortcut.
- Use ⌘Z and ⇧⌘Z to undo and redo, which goes to the slide that changed. Anything else that has changed a file since is left alone. Edits can still be undone after the page is refreshed.
- Anything you do while an edit is being saved waits for it, and then applies to the presentation as it is after that edit.
- Choose "Present" to open the presentation in a new tab, or in a window of its own in Presenter Browser, starting from the current slide.
- Click the presentation's name to change its title and background color.
- Right-click an object or a slide in the list for what you can do to it.
- Press G, then a slide's number or shortcut and Enter, to go to it, like in a presentation. G then S goes to the first slide, C to the start of the current one, E to the end, and B back to where you were. Press ` to see every slide at once.

Edits are made straight away, and change as little else as possible:

- Calculated values keep their calculation, so dragging an object at `LEFT` changes its code to `LEFT + 40`.
- If the value comes from a shared constant, a note offers to change the constant everywhere instead.
- Objects that are created by the same code, such as in a loop, all change together.

### Slides and objects

- Use the toolbar to add a slide, text, a shape, an image, or a component. You can also drop an image onto the slide, which copies it into `public`.
- Drag slides in the list to reorder them, or press ` to see them all at once and drag them there. Slides are grouped by folder when most of them are kept in folders.
- Press ⌘D to duplicate and Delete to remove the selected object, or the current slide if nothing is selected. Delete only removes a slide if you clicked on it in the list.
- Select a component to see its options. Options that aren't set show their default values. A list, like a chart's data, is a table, as long as its items are numbers, text, or records of them.
- Change the name of the variable that an object is kept in from the top of the sidebar. Every use of it in the file changes too.
- The Layers list at the bottom of the sidebar shows everything on the slide, frontmost first. Drag objects in it to change their order, including inside groups, and Shift-click to select several.

Components are found from their types, so nothing needs to be registered. Any function that a library exports is included if it returns an object, a slide, or something with a `group`. The library has to depend on Presenter.js. If a library has its own version of something in the toolbar, like `Text`, the toolbar uses it.

If your presentation doesn't have any components yet, ask for one in the prompt box, which can write a component in your presentation's own code.

A new slide gets its own file in the same folder as your other slides. Removing a slide from the presentation doesn't delete its file.

The buttons next to "Code" have the rest of the presentation's tools:

- The theme has the colors and fonts that your code keeps together in a constant, like `const Theme = { Color: { PRIMARY: Color(…) } }`. Changing one changes the constant. A theme from a library can only be changed while "Edit shared code" is on. If there isn't a theme, ask for one, and it'll be shown here once your code keeps its colors and fonts in a constant.
- The images are the ones in `public`. Choose one to add it to the slide without copying it.
- Export runs your presentation's own `presenter export`, with the settings in `presenter.config.ts`.

Options that are lists or functions still need to be written in code.

### Animations

The timeline below the slide has the slide's builds, and everything that happens in the current one.

- Select an object and choose + next to the builds to animate it in a new build, or "Animation" to animate it along with the rest of the current one. Components also list their own animations, like a graph's `showBars`.
- Add a pause to make whatever comes after it wait.
- Drag a bar to delay an animation, or drag its right edge to change how long it takes. The sidebar has exact times, the easing, and whether whatever comes next waits for it to finish.
- Drag builds, or parts of a build, to reorder them. Drag part of a build onto another build to move it there, or onto + to give it a build of its own.
- Press R to play the current build again, or drag along the ruler to step through it. Space and → go to the next build, like when presenting.
- Drag the top edge of the timeline to resize it, or press A to make room for the slide. It still shows the builds to go between.
- Press Delete to remove the build or the part of one that you last clicked on.

While a build is selected, a dashed outline shows where the selected object starts, with an arrow to where it ends up. Choose an easing from the menu of curves, which preview each one.

While an animation that says what it changes is selected, the object's outline is purple, and moving or changing the object changes where the animation ends up. Choose "Change the slide itself" to change the object from the start instead. Changing an object that the current build doesn't animate also changes it from the start, with a note that offers to animate it.

Objects that fade or draw in are hidden until they do, and are shown again if you remove the animation. Animations that the same code creates are one row, and move together. If a function creates a slide's builds, then only their timing can be changed here.

### Asking for changes

If you have [Claude Code](https://code.claude.com) installed, choose it as the agent in the settings, and then you can describe a change in the box over the slide. Press / to go to it, or P to hide it. The editor runs your own copy of the `claude` command in the presentation's folder, so it uses the account that you've signed in to and counts toward its usage. The editor never sees how you sign in.

To pay for usage through the API instead, choose "Anthropic API key" under "Sign in with" in the settings and save a key there. The editor gives it to Claude Code as `ANTHROPIC_API_KEY`, and everything else works the same. You can also use OpenAI's models with an OpenAI API key, without installing anything. The editor runs that agent itself, with tools that only read and edit files by the same rules as Claude Code, so it can't run commands. Its conversations are saved in `~/.local/state/presenter-editor/agents/openai`, since OpenAI doesn't keep them, and are deleted along with the conversation.

Keys are saved in the macOS keychain, or on Linux in your keyring through `secret-tool`. Anywhere else, they're saved in `~/.config/presenter-editor/keys.json`, which only you can read. They're never saved with the settings or sent to the editor's page, which only shows how a key ends. Without a saved key, `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` is used from the editor's environment, and `OPENAI_BASE_URL` can point to another server that works like OpenAI's.

- Claude Code is told which slide, build, and object you're looking at, and gets a picture of the slide.
- The slide updates as files are saved. Afterwards, the editor goes to the first build that changed and plays it.
- Each request is undone as one step. If you edit the presentation's files some other way while it's working, that's undone along with it.
- Each message from the box over the slide starts a conversation, which opens in the sidebar's Prompts tab. "New conversation" there goes to the box too. Reply there to continue it. Only one can make changes at a time.
- Each reply shows the slide before and after, and which files changed. Click a file to see the lines that changed.
- Choose "Undo" on the last reply that changed files to put them back, as long as nothing else has changed them since. Older replies only list which files they changed, so that conversations stay small. Choose how many replies keep their changes in the settings.
- Choose the frame button to drag a box around part of the slide, which is outlined in the picture that Claude Code gets. Drop or paste images into the box to send them too, like a sketch or a screenshot of what you want.
- Conversations are saved in `~/.local/state/presenter-editor/conversations` (or `$XDG_STATE_HOME`), in a folder for each presentation, so they're there the next time that you open it. Each file says where the presentation was, in case it moves.
- The models and effort levels to choose from are whatever your version of Claude Code says it has.

It can read and edit files in your presentation, and read your libraries, which it can only change while "Edit shared code" is on. It can't change Git's files, installed packages, or Vite's config. Your own Claude Code settings still apply, apart from MCP servers.

It can also run commands in [Claude Code's sandbox](https://code.claude.com/docs/en/sandboxing), where they can't use the network or change files outside of the presentation. They let it check types, and render slides to look at them if the presentation has `skia-canvas`. You can turn this off in the settings. The sandbox needs macOS, or Linux with `bubblewrap` and `socat` installed. Anywhere else, Claude Code only reads and edits files.

If Claude Code isn't installed or signed in, or it can't reply, like when you've reached a usage limit, the editor says why and what to do.

If you haven't installed the Presenter.js skill, the editor downloads the one that's published at presenter.js.org the first time that it's needed, and keeps it in `~/.cache/presenter-editor`.

### Settings

Choose "Settings", or press ⌘, to change the appearance, whether animations play when you go to a build, the Code tab's keys, and which agent to use and how. No agent is used until you choose one. Settings can be for every presentation, which are saved in `~/.config/presenter-editor/settings.json`, or only one, which are saved in its `presenter-editor.json` and used instead.

```json
{
  "appearance": "system",
  "playBuilds": true,
  "vimKeys": false,
  "sendKey": "shift+enter",
  "keepChanges": 5,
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

`appearance` is `"system"`, `"light"`, or `"dark"`. `agent` is `"none"` until you choose one. `keepChanges` is how many of a conversation's latest replies that changed files keep what they changed, which can be `0` or `"all"`. Each one that's kept has a copy of every file that it changed, from before and after.

`configDirectory` is for using a different Claude Code profile, and does the same thing as `CLAUDE_CONFIG_DIR`. Conversations that have already started keep the profile that they started with. `signIn` is `"account"` or `"apiKey"`, for how Claude Code signs in.

### Code

The sidebar has three tabs: Code, Properties, and Prompts. Press 1, 2, or 3 to go to one, or to hide the sidebar if it's already showing. Drag its edge to resize it.

The Code tab shows the code for what's selected. Edit it there, and the slide updates when you stop typing. Code isn't saved while it can't be read, like halfway through typing a bracket, and typing that's close together is undone as one step.

Choose "Vim" for the Code keys in the settings to edit with Vim's keys. It has normal, insert, visual, and visual line modes, with counts, the usual motions (`hjkl`, `w`, `b`, `e`, `0`, `^`, `$`, `gg`, `G`, `{`, `}`, `%`, `f`, `t`, `;`), operators (`d`, `c`, `y`, `>`, `<`), text objects like `iw`, `i"`, and `a(`, and `x`, `p`, `J`, `r`, `~`, `o`, `u`, Ctrl-R, and `.`. Yanking and pasting use the system clipboard. There's no search, macros, or `:` commands.

### Shared code

Anything that comes from a library outside of your presentation, like a title slide or a border, is locked. Choose "Edit shared code" to change it. The library has to be in the same Git repository as your presentation. The editor says how many presentations use the code that changed, but it only checks that your own presentation still looks right, so check the others yourself.

## How it works

- `src/server` runs a presentation's own version of Vite with a plugin that traces its code. `SourceModules` wraps each function call so that when an object is created, the calls that led to it are known. `traceProperties` follows a property back through those calls, including any constants, spreads, and parameters, to find everywhere that it could be changed. `SourceEditor` makes the changes, and `SourceFiles` decides which files can be changed.
- `src/runtime` runs in the presentation's page before its code does. It collects what the traced code reports, and how each object is drawn.
- `ComponentCatalog` uses the presentation's own version of TypeScript to find components and their options. `SlideEditor` and `AnimationEditor` write the code for adding, removing, and reordering, which is formatted with the presentation's version of Prettier if the file was already formatted.
- `AgentRunner` runs coding agents, and compares files from before and after so that their changes can be undone. An agent that people install only has to say how to run its command and what the JSON that it prints means, as in `claudeCode`. An agent that the editor runs itself, like `openAi`, sends requests to its API with a key and uses the tools in `fileTools`. `KeyStore` keeps API keys in the system's keyring, and `SkillStore` downloads the guide to Presenter.js for agents.
- `ConversationStore` saves conversations with agents, `DeckTools` finds a presentation's images and theme and runs exports, and `clipboard` rewrites the imports of copied objects.
- `src/client` is the editor's page, which shows the presentation in a frame. `editor.ts` creates each part of it, and the parts reach each other through the `Editor`:
  - `session`: the presentation that's loaded (`PresentationFrame`), what's showing and selected, and the code that it comes from. `EditQueue` runs anything that changes the code one at a time, since each change reloads the presentation.
  - `canvas`: what's on top of the slide, like the selection, dragging, and snapping. `hitTesting` finds objects by drawing each one on its own.
  - `edits`: changes to objects and slides. `planEdit` works out which of the places that a property could be changed to use, and `valueCode` writes the code for a value.
  - `animation`, `text`, `panel`, `interface`, and `agent`: the timeline, editing text on the slide, the sidebar, everything else around the slide, and asking for changes.

`src/server/sourceRewriting.test.ts` tests the code that rewrites files, and runs with the rest of the tests in the repository.

After each edit, the editor checks that the object changed as expected once the presentation reloads, and undoes the edit if it didn't.
