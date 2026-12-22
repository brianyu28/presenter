# Terminal

`Terminal` shows a terminal on a slide and animates it: typing commands, printing their output as it comes, programs that ask for input, and running a command again with different flags.

```ts
import { Slide } from "presenter";
import { Terminal } from "presenter-code";

const terminal = Terminal({ window: { title: "zsh" }, cols: 48, x: 240, y: 600 });

export const RunSlide = Slide({
  objects: [terminal.group],
  animations: [
    terminal.run("python3 greet.py", "Hello, world!"),
    terminal.run("npm test", [
      [{ text: "PASS", color: "green" }, " math.test.ts"],
      { wait: 500 },
      "Done",
    ]),
  ],
});
```

Like `Code`, `Terminal(props)` returns a `group` to add to the slide's objects, and methods that each return the animations for one build.

- [Code or Terminal?](#code-or-terminal)
- [Commands](#commands)
- [Output](#output)
- [Colors](#colors)
- [Without a prompt](#without-a-prompt)
- [Running a command again](#running-a-command-again)
- [Size and scrolling](#size-and-scrolling)
- [Focus and caret](#focus-and-caret)
- [Options](#options)

## Code or Terminal?

They're separate components, built on the same engine, because they work differently:

- **What changes.** Code is a document, edited anywhere, and each version can come from a file. A terminal mostly adds to the end: a command, its output, then a prompt. Only the command being typed is edited.
- **Colors.** Code is highlighted by a grammar. Terminal output is whatever colors you give it, and typed commands are one color.
- **Size.** Code makes room before an edit, so it doesn't move while it's typed. A terminal grows as output appears, up to `maxLines`, then scrolls, as a real one does.
- **The caret.** Code's is a bar that shows while typing. A terminal's is a block that's always there.

Everything else is shared: windows, focus, the caret, resizing, and scrolling all work the same way, and find text in the same way. Like `Code`s, any number of terminals can share a slide, with each other and with `Code`s. See [Code](Code.md) for those, and for how the engine works.

## Commands

| Method                              | What it does                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| `run(command, output?, options?)`   | Types a command, presses Enter, prints its output, and shows the prompt.        |
| `type(text, options?)`              | Types at the caret, without pressing Enter.                                     |
| `enter(output?, options?)`          | Presses Enter, prints output, and shows the prompt, unless `showPrompt: false`. |
| `edit(command, options?)`           | Changes what's typed after the prompt, deleting and typing what's different.    |
| `print(output, options?)`           | Prints output, with no prompt after it.                                         |
| `rerun(command, output?, options?)` | Runs the last command again, changed. See below.                                |
| `clear(options?)`                   | Clears all but the line with the caret, which moves to the top.                 |

`type` and `enter` split `run` into two builds, to pause on a command before running it:

```ts
animations: [
  terminal.type("python3 greet.py"),
  // Enter, and the output, with no prompt after it, for a slide about one command
  terminal.enter("Hello, world!", { showPrompt: false }),
],
```

`edit` changes a command that's been typed but not run, like adding a flag:

```ts
terminal.type("git log"),
terminal.edit("git log --oneline -5"),
terminal.enter(log),
```

To change the prompt from then on, as after `cd`, pass `prompt`:

```ts
terminal.run("cd src", undefined, { prompt: [{ text: "~/app/src", color: "cyan" }, " $ "] });
```

## Output

Output is a line, or a list of steps:

| Step                | What it does                                                        |
| ------------------- | ------------------------------------------------------------------- |
| a line              | Prints the line, then a newline. Lines are below.                   |
| `{ write: line }`   | Prints the line with no newline, so the next output continues it.   |
| `{ wait: ms }`      | Waits, as a program does while it works.                            |
| `{ input: "text" }` | Types input, as the person at the keyboard does, and presses Enter. |

```ts
terminal.run("npm install", [
  { write: "Installing packages..." },
  { wait: 900 },
  { text: " done", color: "green" },
  { text: "added 42 packages in 2s", color: "gray" },
]);
```

By default, each step's lines appear at once. `msPerLine` prints them a line at a time. `delay`, 250 ms by default, is the pause after Enter before output, and before the next prompt.

## Colors

A line is plain text, text in a color, or a list of pieces of either:

```ts
"Hello, world!";
{ text: "Too high!", color: "yellow" };
[{ text: "PASS", color: "green" }, " src/math.test.ts ", { text: "(3 tests)", color: "gray" }];
```

A color is any Presenter `Color`, like `Color("#ff8800")`, or one of the terminal's named colors: `black`, `red`, `green`, `yellow`, `blue`, `magenta`, `cyan`, `white`, `gray`, and `brightRed` through `brightWhite`. `colors` changes them, like `colors: { green: Color("#00ff88") }`.

A list of output is always a list of steps, never one line's pieces. So a line of several colors in a list of output is a list inside the list:

```ts
terminal.run("ls", [[{ text: "src", color: "blue" }, "  package.json"]]);
```

Text that isn't given a color is the terminal's `color`, the prompt is `promptColor`, and what's typed is `inputColor`. The prompt is a line too:

```ts
Terminal({ prompt: [{ text: "~/app", color: "cyan" }, " $ "] });
```

Output from a real program can be copied into a file and imported with `?raw`. If it was saved with color codes in it, like `FORCE_COLOR=1 npm test > test.txt`, those colors are kept too, as the terminal's named colors.

`theme` sets all of a terminal's colors at once. The default is GitHub Dark's:

```ts
import { DEFAULT_TERMINAL_THEME, Terminal } from "presenter-code";

const theme = { ...DEFAULT_TERMINAL_THEME, background: Color("#000000") };
const terminal = Terminal({ theme });
```

It has a `background`, `foreground`, `caret`, `selection` (the focus highlight), `titleBar`, `title`, and the named `colors`.

## Without a prompt

`prompt: null` shows only a program's output, and what's typed into it. `text` is what's on the screen at first.

```ts
const terminal = Terminal({
  prompt: null,
  text: ["I'm thinking of a number from 1 to 100.", { write: "Your guess: " }],
});

terminal.showCaret(),
terminal.print([{ input: "50" }, { text: "Too high!", color: "yellow" }, { write: "Your guess: " }]),
terminal.print([{ input: "37" }, { text: "Got it!", color: "green" }]),
```

Without a prompt, the caret starts hidden.

## Running a command again

`rerun(command, output)` shows trying a command another way. The last command's output fades away, the command is edited where it is, deleting and typing only what's different, and it's run again:

```ts
terminal.run("curl localhost:5000/hello/Ada", "Hello, Ada!"),
terminal.rerun("curl -i localhost:5000/hello/Ada", [...headers, "", "Hello, Ada!"]),
terminal.rerun("curl -I localhost:5000/hello/Ada", headers),
```

`clearDuration` is how long output takes to fade, for `rerun` and `clear`.

## Size and scrolling

A terminal starts as tall as its `text` and prompt, and `cols` wide. As output appears, it grows to fit, up to `maxLines` lines, 12 by default, and then scrolls to keep the last line in view. It grows wider for long lines too, unless `maxCols` is set, past which lines are cut off. Lines don't wrap. With `grow: false`, it stays its size and only scrolls.

It doesn't shrink when output is cleared. `resize({ lines, cols })` changes its size, and `scroll(line)` scrolls, as for `Code`.

## Focus and caret

`focus(target)`, `addFocus(target)`, and `unfocus()` work as for `Code`, with any number of parts in focus at once, and find text on the screen in the same way, like `terminal.focus("200 OK")`. Text outside the focus dims to 0.4. If the focused text is cleared, the focus fades with it, and the rest comes back.

The caret is a block, behind the text, that's always shown while there's a prompt. `caret: "typing"` shows it only while typing, as `Code` does, and `caretStyle: "bar"` makes it a bar. `showCaret()` shows it at the end, and `hideCaret()` hides it.

`focus` can share a build with a command, to point at output as it's printed. The highlight waits for its text, while the rest dims right away:

```ts
[...terminal.run("pytest", results), ...terminal.focus("3 passed")],
```

`terminal.group` is one object, so it can be animated too, like its `x`, `fontSize`, or `backgroundColor`. See [Animating the block itself](Code.md#animating-the-block-itself).

## Options

### `Terminal(props)`

| Prop              | Default           | Meaning                                                  |
| ----------------- | ----------------- | -------------------------------------------------------- |
| `prompt`          | `"$ "`            | A line before each command, or `null`.                   |
| `text`            | `[]`              | Output on the screen at first, above the first prompt.   |
| `lines`           | fit the text      | Visible lines at first.                                  |
| `cols`            | `60`              | Visible columns at first.                                |
| `grow`            | `true`            | Grow as output appears.                                  |
| `maxLines`        | `12`              | The most lines it grows to, before scrolling.            |
| `maxCols`         | `null`            | The most columns it grows to.                            |
| `window`          | `false`           | A title bar: `true`, or `{ title, ... }`, as for `Code`. |
| `titleFontFamily` | `sans-serif`      | The font of a window's title.                            |
| `theme`           | GitHub Dark       | The terminal's colors, unless they're set below.         |
| `color`           | the theme's       | Output's color, where it isn't given another.            |
| `promptColor`     | `"green"`         | The prompt's color, where it isn't given another.        |
| `inputColor`      | `color`           | The color of typed commands and input.                   |
| `colors`          | the theme's       | Changes to the named colors.                             |
| `caret`           | `"always"`        | When the caret shows.                                    |
| `caretStyle`      | `"block"`         | `"block"` or `"bar"`.                                    |
| `caretColor`      | the theme's       |                                                          |
| `caretWidth`      | `0.08 × fontSize` | The width of a bar caret.                                |
| `padding`         | `0.5 × fontSize`  |                                                          |
| `backgroundColor` | the theme's       |                                                          |
| `edits`           | `{}`              | Defaults for every animation, as below.                  |
| `focus`           | `{}`              | Defaults for every focus, as for `Code`.                 |

`x`, `y`, `anchor`, `opacity`, `fontFamily`, `fontSize`, `lineSpacing`, `backgroundRounding`, and `isBackgroundVisible` are as for `Code`.

### Animations

Every method takes these options, and `Code`'s edit options, like `msPerChar` and `duration`:

| Option          | Default | Meaning                                                             |
| --------------- | ------- | ------------------------------------------------------------------- |
| `msPerChar`     | `45`    | Milliseconds to type each character.                                |
| `msPerDelete`   | `25`    | Milliseconds to delete each character.                              |
| `msPerLine`     | `0`     | Milliseconds between lines of output, or 0 for each step at once.   |
| `delay`         | `250`   | Milliseconds after Enter before output, and before the prompt.      |
| `clearDuration` | `400`   | Milliseconds for output to fade, for `rerun` and `clear`.           |
| `prompt`        |         | The prompt from now on.                                             |
| `showPrompt`    | `true`  | Whether a prompt follows the output of `run`, `enter`, and `rerun`. |
| `duration`      | `null`  | Stretch or squeeze the whole animation to this many milliseconds.   |

## Limitations

- Lines don't wrap at the terminal's width.
- There's no redrawing a line, as progress bars do. Use `{ write }` steps to finish a line later instead.
- Text has colors, but not background colors or bold.
- Commands and output of one terminal can't overlap in time, as for `Code`'s edits.
