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
use a different port, choose File > Change Port… (Cmd+Shift+P or Ctrl+Shift+P).
