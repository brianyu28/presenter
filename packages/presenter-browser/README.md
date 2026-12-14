# Presenter Browser

A Chromium application to show a Presenter.js presentation in a borderless window.

Run the app with `npm run start`.

Build the app with `npm run make`.

## Usage

To automatically launch Presenter Browser when running `npm run serve` from
a Presenter.js presentation, set the script in `package.json` to:

```json
"serve": "BROWSER=Presenter vite --open"
```

When opened on its own, Presenter Browser shows the presentation running at
`http://localhost:8080`. If there isn't one yet, it waits for one to start. To
use a different port, choose File > Open Presentation… (Cmd+Shift+P or
Ctrl+Shift+P).

Presenter Browser can also show the [visual editor](../presenter-editor), in a
window with a title bar and menus. To open the editor when it's already running,
choose File > Open Editor… (Cmd+Shift+E or Ctrl+Shift+E), which uses the
editor's port, 8090, unless you change it. To open the editor in Presenter
Browser whenever it starts, set the presentation's `editor` script to:

```json
"editor": "BROWSER=Presenter npx --yes presenter-editor"
```

In the editor, "Present" opens the presentation in its own window, without a
frame, as usual.
