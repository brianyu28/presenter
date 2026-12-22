# presenter-code

Animated code and terminals for [Presenter.js](https://presenter.js.org) presentations: type code, change it, move it around, and point at parts of it, or run commands in a terminal.

## Get Started

```bash
npm install presenter-code shiki
```

[Shiki](https://shiki.style) highlights the code. Leave it out for terminals and plain text.

```ts
import { Slide } from "presenter";
import { Code, Terminal } from "presenter-code";
import { codeLanguage } from "presenter-code/shiki";
import pythonGrammar from "shiki/langs/python.mjs";

const python = codeLanguage(pythonGrammar);

const code = Code('print("Hello!")', { language: python, x: 200, y: 200 });
const terminal = Terminal({ x: 200, y: 600 });

export const HelloSlide = Slide({
  objects: [code.group, terminal.group],
  animations: [
    code.to('name = "Ada"\nprint(f"Hello, {name}!")'),
    code.focus("{name}"),
    terminal.run("python3 hello.py", "Hello, Ada!"),
  ],
});
```

Each has a `group` to add to the slide's objects, and methods that each return the animations for one build. Call the methods in the order they play, and make a new `Code` or `Terminal` for each slide.

- [Code](https://github.com/brianyu28/presenter/blob/main/packages/presenter-code/docs/Code.md): editing, moving, and focusing on code, languages, and themes
- [Terminal](https://github.com/brianyu28/presenter/blob/main/packages/presenter-code/docs/Terminal.md): commands, output, and prompts

## Your Own Defaults

Code and terminals look like GitHub Dark, in a monospace font that comes with the system. Every font, size, and color is a prop, so to use your own throughout a presentation, wrap `Code` and `Terminal`:

```ts
import { Color } from "presenter";
import * as Base from "presenter-code";
import { codeTheme } from "presenter-code/shiki";

const fonts = {
  fontFamily: "'JetBrains Mono', monospace",
  titleFontFamily: "Inter, sans-serif",
};

const background = Color("#101014");
const theme = codeTheme({ editor: { background } });
const terminalTheme = { ...Base.DEFAULT_TERMINAL_THEME, background };

export type Code = Base.Code;
export function Code(source: string | Base.StyledLines, props: Partial<Base.CodeProps> = {}): Code {
  return Base.Code(source, { ...fonts, theme, ...props });
}

export type Terminal = Base.Terminal;
export function Terminal(props: Partial<Base.TerminalProps> = {}): Terminal {
  return Base.Terminal({ ...fonts, theme: terminalTheme, ...props });
}
```

Any monospace font works. It's measured as the code is drawn, so there's nothing else to set.

## Development

```bash
pnpm --filter presenter-code build
```
