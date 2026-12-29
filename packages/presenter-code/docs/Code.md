# Code

`Code` shows syntax-highlighted code on a slide and animates it: typing it, changing it, moving parts of it around, and pointing at parts of it.

```ts
import { Slide } from "presenter";
import { Code } from "presenter-code";

import fibonacci from "../code/fibonacci.py?raw";
import { python } from "../languages";

const code = Code(fibonacci, { language: python, x: 240, y: 600 });

export const FibonacciSlide = Slide({
  objects: [code.group],
  animations: [code.focus({ lines: [3, 4] }), code.focus("fibonacci(i)"), code.unfocus()],
});
```

`Code(source, props)` returns an object with a `group` to add to the slide's objects, and methods that each return the animations for one build. `group` is the whole block as one object, which can be [animated like any other](#animating-the-block-itself).

`python` is made once, in a file of the presentation's own, from a grammar imported from Shiki. See [Languages](#languages).

For a terminal, with commands, output, and prompts, see [Terminal](Terminal.md). It's built on the same engine.

- [Where code comes from](#where-code-comes-from)
- [Finding code](#finding-code)
- [Animations](#animations)
- [Options](#options)
- [Rules](#rules)
- [Syntax highlighting](#syntax-highlighting)
- [Fonts](#fonts)
- [How it works](#how-it-works)
- [Limitations](#limitations)

## Where code comes from

### Files

Most of the time, keep code in real files next to the slides, where it's easy to edit, format, and run. Vite imports a file's text with `?raw`:

```ts
import v1 from "../code/greet/1.py?raw";
import v2 from "../code/greet/2.py?raw";

const code = Code(v1, { language: python, fit: [v2] });
// later: code.to(v2)
```

`language` is a language from the presentation's languages file. Without one, the code is plain text.

Each version of code that changes is its own file. `code.to(v2)` works out how to get there.

TypeScript needs Vite's types to understand `?raw`, which presentations made with `npm create presenter` have (`"types": ["vite/client"]`).

### Inline

A template literal works too. When its first line is blank, as below, that line and the indentation every line shares are removed, so code can be indented to match the slide's source:

```ts
const code = Code(
  `
  def countdown(n):
      while n > 0:
          print(n)
          n -= 1
  `,
  { language: python },
);
```

Tabs become `tabSize` spaces, and blank lines at the end are removed. Set `dedent: false` to keep the rest exactly.

### Already colored

Code that's already colored works too: a list of lines, each a list of characters like `{ char: "d", color: Color("#ff7b72") }`.

## Finding code

Every method that needs a place in the code takes a `CodeTarget`, which finds code by what it says:

| Target                               | Finds                                                                                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"steps"`                            | The one place this text appears. Text that starts or ends with a letter, digit, or `_` only matches whole words, so `"if"` doesn't match inside `elif`. |
| `/print\(.*\)/`                      | The one match of a regular expression.                                                                                                                  |
| `{ text: "steps", nth: 2 }`          | The second match, counting from 1.                                                                                                                      |
| `{ text: "steps", in: { line: 4 } }` | A match within other code. `in` takes any target.                                                                                                       |
| `{ line: 3 }`, `{ lines: [3, 5] }`   | Whole lines, counting from 1, without their indentation.                                                                                                |
| `{ from: "def", to: ":" }`           | From the start of `from` to the end of the first `to` after it.                                                                                         |

If text appears more than once, the error says on which lines, and suggests a target that's specific:

```
"message" appears 3 times, on lines 2, 3, 4. Use { text: "message", nth: 2 },
{ text: "message", in: { line: 3 } }, or longer text.
```

Targets look at the code **as it is at that point in the slide**, after every animation made before it. Line 3 after an edit that adds a line above it is a different line than before.

`code.find(target)` returns where a target is, as `{ start, end }` offsets into `code.code`.

## Animations

Each method returns `UnitSlideAnimation[]`, which is one build, or can be combined with others in one build.

### Writing and changing code

| Method                            | What it does                                                                                    |
| --------------------------------- | ----------------------------------------------------------------------------------------------- |
| `write(options?)`                 | Types the code given to `Code`. Use with `hidden: true`, which starts with it unwritten.        |
| `erase(options?)`                 | Deletes all of the code.                                                                        |
| `to(code, options?)`              | Changes the code into another version, moving what moved and typing and deleting the rest.      |
| `replace(target, text, options?)` | Replaces what a target finds with exactly this text.                                            |
| `insert(text, at, options?)`      | Types text at a point.                                                                          |
| `remove(target, options?)`        | Deletes what a target finds. `{ line }` and `{ lines }` remove whole lines, with their newline. |
| `move(target, to, options?)`      | Moves code to another place.                                                                    |

`to` is the one to reach for: give it the next version, and it finds the edits a person would make. It types and deletes whole tokens, presses Enter at the end of a line to start a new one, and opens a new line above another rather than pushing it down character by character. Indentation at the start of a typed line appears at once, as in an editor.

`replace`, `insert`, and `remove` say exactly what to change, for when `to` doesn't pick the edit you have in mind.

#### Points

`insert` and `move` take an `InsertionPoint`:

| Point                | Where                                                                                                          |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| `{ before: target }` | Just before some code.                                                                                         |
| `{ after: target }`  | Just after some code.                                                                                          |
| `{ endOfLine: 3 }`   | At the end of line 3.                                                                                          |
| `{ beforeLine: 3 }`  | On a new line above line 3, with its indentation.                                                              |
| `{ afterLine: 3 }`   | On a new line below line 3, with its indentation, or one level more if line 3 ends with `:`, `{`, `(`, or `[`. |

```ts
code.insert(', "plums"', { after: '"pears"' });
code.insert("fruits.sort();", { afterLine: 1 });
```

For `beforeLine` and `afterLine`, text that doesn't start with a space is indented to fit; text that does is left as it is.

### Moving code

Code that moves glides to its new place, instead of being deleted and typed again. `to` finds moves on its own, and `move` makes one explicitly.

What `to` treats as a move:

- **Lines**, compared without their indentation. A line that's gone from one place and appears somewhere else moves there, if it has at least 3 letters, digits, or underscores, so it's not a coincidence. Lines next to it that moved with it come along, like a closing brace or a blank line. Of the ways to line up two versions, the one that keeps the most lines at their indentation wins, so a function that moves out of another is what moves, not the function around it.
- **Indentation.** Lines whose indentation changed slide left or right.
- **Text within lines**, like swapped arguments. A run of tokens deleted in one place and inserted in another moves, if it has at least 2 characters other than spaces, one of them a letter, digit, or underscore. The longest runs are matched first. When typing, text bound for a line that the edit adds is typed there instead, since moves land before typing starts; a morph moves it.

After the moves, anything left is typed. Set `moves: false` to type everything instead. When a typed line pushes lines down, typing waits `shiftDuration` for them to slide out of the way.

Moving between lines, code steps aside, fades a little, travels, and drops into place, while lines in its way slide over. Moving within a line, code hops over or under what it passes.

`move` takes whole lines to a new line:

```ts
code.move({ line: 2 }, { afterLine: 4 }); // indented to fit after line 4
code.move({ lines: [5, 8] }, { beforeLine: 1 }); // indented like line 1
code.move({ lines: [2, 3] }, { beforeLine: 1, indent: 0 }); // the first line at no indentation
```

The other lines keep their indentation relative to the first. Or it takes text within lines to a point:

```ts
code.move(", body", { before: ", subject" });
```

### Morphing

`transition: "morph"` changes code all at once instead of typing it: code in both versions moves to its new place, code that's only in the old version fades out, and code that's only in the new version fades in, over `moveDuration`.

```ts
code.to(comprehension, { transition: "morph" });
```

### Focus

| Method                       | What it does                                              |
| ---------------------------- | --------------------------------------------------------- |
| `focus(target, options?)`    | Highlights code, or moves the highlight to new code.      |
| `addFocus(target, options?)` | Highlights more code, keeping what's already highlighted. |
| `unfocus(options?)`          | Hides every highlight and undims the code.                |

Both take a target, or a list of targets to highlight several parts of the code at once.

```ts
code.focus({ lines: [3, 4] });
code.focus({ from: "return fibonacci", to: "n - 2)" });
code.focus({ lines: [1, 5] }, { shape: "box" });
```

The highlight hugs the code: each line's part runs from its indentation, or where the code starts, to where the line's text ends, so a focus on an `if` and its body is shaped like the code. `shape: "box"` draws one rectangle around it all. Moving from one focus to another, the shape stretches and slides into the next one.

The code outside the focus dims to `dim`, 0.4 by default. `dim: 1` leaves it alone, to focus with the highlight alone, and `highlight: false` leaves out the highlight, to focus by dimming alone.

### Several focuses

Any number of parts of the code can be in focus at once, each with its own highlight. `addFocus` adds to what's in focus, and a list focuses on several parts in one build:

```ts
code.focus({ text: "rate", in: { line: 1 } }),
code.addFocus([{ line: 2 }, { text: "rate", in: { line: 4 } }]),
code.focus([{ line: 4 }, { line: 5 }]),
code.unfocus(),
```

`focus` replaces what's in focus: a part that's in both stays where it is, the others move to the new parts in order, top to bottom, and any left over fade in or out. Code in any part stays bright, and the rest dims. Each part keeps the look it was given, like its `color` and `shape`, but there's one `dim` for the block, which the latest `focus` or `addFocus` sets. To drop one part, `focus` on the rest.

### Focus during edits

The focus stays on its code as the code changes: when lines are added above it, when it's moved, or when it's typed into. Code typed outside the focus is dimmed as it's typed. If a part's code is deleted, its highlight fades out, and once every part's has, the code they dimmed comes back.

To unfocus as an edit starts, pass `unfocus: true` to the edit, or call `unfocus()` in the same build:

```ts
code.focus("def average(values):"),
code.to(after, { unfocus: true }),
```

Calling `focus` after an edit, in the same build, moves the focus while the code changes, even to code that the edit is about to type. See [Several at once](#several-at-once).

### The caret

The caret is the bar where code is being typed. When it shows is up to you:

| `caret`              | When it shows                                                        |
| -------------------- | -------------------------------------------------------------------- |
| `"typing"` (default) | While code is being typed, fading out just after.                    |
| `"always"`           | Once it's shown, it stays where the last edit left it.               |
| `"never"`            | Not during edits. An edit with `"never"` hides it if it was showing. |

Set it for the whole block in `Code`'s props, or for one edit in its options. It starts hidden either way.

| Method                     | What it does                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------- |
| `showCaret(at?, options?)` | Shows the caret at a point, or where it last was. If it's showing, it glides there. |
| `hideCaret(options?)`      | Hides it.                                                                           |

```ts
const code = Code(source, { language: javascript, caret: "always" });
// ...
code.showCaret({ after: '"pears"' }), // wait here while talking
code.insert(', "plums"', { after: '"pears"' }), // types right there
code.hideCaret(),
code.replace("fruits);", "fruits.join());", { caret: "never" }),
```

The caret glides from one edit to the next, and follows its line when lines slide. While code moves, it hides, and comes back at the end of its line.

### Scrolling and size

| Method                              | What it does                             |
| ----------------------------------- | ---------------------------------------- |
| `scroll(line, options?)`            | Scrolls so that a line is at the top.    |
| `resize({ lines, cols }, options?)` | Changes how many lines and columns show. |

By default, the block is just big enough for the code and every version in `fit`. If an edit needs more room, the block grows first, unless `grow: false`. A block that's anchored at its center or top stays centered as it grows.

`code.group.width` and `code.group.height` are about the block's size when it's made, to place other objects by. They're estimates, since a font can't be measured until it's drawn: for most monospace fonts, whose characters are 0.6 times as wide as the font size, they're within a few percent. They don't change as the block grows. For exactly where it's drawn, use `ctx.boundsOf(code.group)` in an object made with `defineObject`.

### Several at once

The code, focus, scroll, and size are separate properties of the block, so animations of different ones can share a build. Each method returns a list of animations, so spread them into one:

```ts
animations: [
  // Scroll to a function while focusing on it
  [...code.scroll(8), ...code.focus({ lines: [8, 9] })],
  // Add a line, and focus on it as it's typed
  [...code.insert("count += 1", { afterLine: 9 }), ...code.focus({ line: 10 })],
],
```

Call the methods in order, as always: the `focus` above finds line 10 in the code after the `insert`. Two edits can't share a build, since they're both animations of the code. See [Rules](#rules).

### Animating the block itself

`code.group` is one object, and `Animate`, `FadeIn`, and Presenter.js's other animations work on it, including in the same build as its methods. As well as `x`, `y`, `opacity`, `scale`, and `rotation`, these properties can be animated:

- **Sizes:** `fontSize`, `lineSpacing`, `padding`, `cornerRadius`, `caretWidth`. The code is laid out again at each moment, so it stays sharp and everything stays lined up.
- **Colors:** `backgroundColor`, `caretColor`, `lineNumberColor`

```ts
import { Animate, Easing } from "presenter";

animations: [
  // Move aside and shrink, while the focus moves
  [
    Animate(code.group, { x: 240, fontSize: 60 }, { duration: 800, easing: Easing.CUBIC }),
    ...code.focus("fibonacci(i)"),
  ],
],
```

`padding`, `cornerRadius`, and `caretWidth` are `null` unless they're set, which scales them with the font size. To animate one, give it a number in `Code`'s props first.

Its `text`, `focus`, `caret`, `lines`, `cols`, and `scrollTop` are what the methods animate. Leave those to the methods, which keep track of them.

### Several on one slide

A slide can have any number of `Code`s and `Terminal`s, and they can animate in the same build. Each keeps its own record of how it looks, so they don't affect each other. A build is one list of animations, so spread each one's into it:

```ts
const left = Code(loopPy, { language: python, x: 1890, y: 620, anchor: Anchor.TOP_RIGHT });
const right = Code(loopRs, { language: rust, x: 1950, y: 620, anchor: Anchor.TOP_LEFT });

Slide({
  objects: [left.group, right.group],
  animations: [
    [...left.focus({ from: "for", to: "x * x" }), ...right.focus({ from: "for", to: "x * x;" })],
    [...left.to(sumPy, { unfocus: true }), ...right.to(sumRs, { unfocus: true })],
  ],
});
```

Give them the same `lines` and `cols` to make them the same size.

### Windows

`window: true` puts the code in a window, with a title bar and macOS's close, minimize, and zoom buttons. `window: { title: "app.py" }` adds a title. The window resizes with the code.

```ts
const code = Code(app, { language: python, window: { title: "app.py" } });
```

| Window option     | Default           | Meaning                                   |
| ----------------- | ----------------- | ----------------------------------------- |
| `title`           | `null`            | Text in the middle of the title bar.      |
| `barColor`        | the theme's       |                                           |
| `titleColor`      | the theme's       |                                           |
| `titleFontFamily` | `titleFontFamily` |                                           |
| `buttons`         | `true`            | Whether to draw the three window buttons. |

The title bar is `1.5 × fontSize` tall, and the title is `0.7 × fontSize`, so they scale with the code.

## Options

### `Code(source, props)`

| Prop                  | Default               | Meaning                                                              |
| --------------------- | --------------------- | -------------------------------------------------------------------- |
| `language`            | `null`                | A language, like one from `codeLanguage()`. `null` is plain text.    |
| `theme`               | `DEFAULT_CODE_THEME`  | A theme, like one from `codeTheme()`. See below, and for `recolor`.  |
| `dedent`              | `true`                | Remove a template literal's blank first line and shared indentation. |
| `tabSize`             | `4`                   | Spaces for each tab.                                                 |
| `hidden`              | `false`               | Start with the code unwritten, for `write()`.                        |
| `lines`, `cols`       | fit the code          | Visible lines and columns.                                           |
| `fit`                 | `[]`                  | Other versions to make room for from the start.                      |
| `grow`                | `true`                | Grow before an edit that needs more room.                            |
| `window`              | `false`               | A title bar, as above: `true`, or `{ title, ... }`.                  |
| `titleFontFamily`     | `sans-serif`          | The font of a window's title.                                        |
| `x`, `y`, `anchor`    | `0`, `0`, top left    | Where the block goes.                                                |
| `opacity`             | `1`                   |                                                                      |
| `fontFamily`          | Menlo, or one like it | See [Fonts](#fonts).                                                 |
| `fontSize`            | `100`                 |                                                                      |
| `lineSpacing`         | `1.15`                | From one line to the next, as a multiple of `fontSize`.              |
| `padding`             | `0.6 × fontSize`      |                                                                      |
| `backgroundColor`     | the theme's           |                                                                      |
| `cornerRadius`        | `0.3 × fontSize`      |                                                                      |
| `isBackgroundVisible` | `true`                |                                                                      |
| `lineNumbers`         | `false`               |                                                                      |
| `lineNumberColor`     | the theme's           |                                                                      |
| `firstLineNumber`     | `1`                   |                                                                      |
| `caret`               | `"typing"`            | When the caret shows, unless an edit says otherwise.                 |
| `caretColor`          | the theme's           |                                                                      |
| `caretWidth`          | `0.08 × fontSize`     |                                                                      |
| `edits`               | `{}`                  | Defaults for every edit, as below.                                   |
| `focus`               | `{}`                  | Defaults for every focus, as below.                                  |

### Edits

The options of `write`, `erase`, `to`, `replace`, `insert`, `remove`, and `move`:

| Option              | Default  | Meaning                                                                     |
| ------------------- | -------- | --------------------------------------------------------------------------- |
| `transition`        | `"type"` | `"type"` a keystroke at a time, or `"morph"` all at once.                   |
| `msPerChar`         | `35`     | Milliseconds to type a character.                                           |
| `msPerDelete`       | `20`     | Milliseconds to delete a character. `erase` uses `8`.                       |
| `pauseBetweenEdits` | `300`    | Milliseconds between separate edits, while the caret moves to the next one. |
| `instantIndent`     | `true`   | Indentation at the start of a typed line appears at once.                   |
| `shiftDuration`     | `250`    | Milliseconds for lines to slide when one is added or removed above them.    |
| `moves`             | `true`   | Find moved code. `replace`, `insert`, and `remove` default to `false`.      |
| `moveDuration`      | `900`    | Milliseconds for code to move, and for a whole morph.                       |
| `caret`             | `Code`'s | When the caret shows during this edit.                                      |
| `duration`          | `null`   | If set, the whole edit is stretched or squeezed to take this long.          |
| `unfocus`           | `false`  | Hide the focus and undim the code as the edit starts.                       |

`insert` and `move` also take `indent`: spaces of indentation for the first inserted or moved line, with the rest kept relative to it. For `insert`, it applies with `beforeLine` and `afterLine`, so a line can go after an indented one without its indentation:

```ts
code.insert('greet("Ada")', { afterLine: 2 }, { indent: 0 });
```

Each call can set its own, so one edit can be faster or slower than the rest without working out a duration:

```ts
code.write({ msPerChar: 15 }); // Faster than the block's 35
code.to(v2, { duration: 2000 }); // Exactly 2 seconds
```

With both, `duration` wins: the edit is timed with `msPerChar` and the others, then stretched or squeezed to fit. `msPerChar` only times typing, so to speed up a change with deletions too, set `msPerDelete` as well. Animations that type nothing, like `focus`, `showCaret`, `scroll`, and `resize`, only take a `duration`.

### Focus

| Option         | Default           | Meaning                                                       |
| -------------- | ----------------- | ------------------------------------------------------------- |
| `shape`        | `"hug"`           | `"hug"` follows the code's outline. `"box"` is one rectangle. |
| `dim`          | `0.4`             | Opacity of code outside the focus. `1` leaves it alone.       |
| `highlight`    | `true`            | Draw the highlight.                                           |
| `color`        | the theme's       |                                                               |
| `paddingX`     | `0.18 × fontSize` |                                                               |
| `paddingY`     | `0.04 × fontSize` |                                                               |
| `cornerRadius` | `0.14 × fontSize` | Radius of the corners.                                        |
| `duration`     | `600`             |                                                               |
| `easing`       | `Easing.CUBIC`    |                                                               |

## Rules

A `Code` keeps track of what its code looks like after each animation it makes, so that the next one starts from there. That makes three rules:

1. **Call its methods in the order the animations play.** Each method changes the code as the next one sees it. Making a build's animations ahead of the one before it animates from the wrong place.
2. **Use each `Code` on one slide.** Every slide starts over from its objects as they were made, but a `Code` doesn't, so a second slide would start from where the first left off. Make a new `Code` for each slide, even with the same source. A slide can have as many `Code`s as it likes.
3. **Edit each `Code` at most once in a build.** Two edits of the same `Code` in one build both animate all of its code from start to finish, and the second wins. Make one `to()` with the end result instead, or put them in separate builds. The same goes for two of anything else, like two `focus`es, or `showCaret` with an edit that moves the caret, or `scroll` or `resize` with an edit that scrolls or grows the block. Different ones, like an edit, a `focus`, and a `scroll`, can share a build.

Also, make all of a slide's animations when the slide is defined, as slides usually are, rather than later.

## Syntax highlighting

### How code gets its colors

Code is highlighted by [Shiki](https://shiki.style), which uses the same TextMate grammars and themes as VS Code, through `presenter-code/shiki`. Nothing else imports Shiki, so a presentation that doesn't highlight code doesn't need it, and gets none of it. Highlighting is synchronous, so slides are highlighted as they're defined, in the browser and when exporting from Node.js.

Each character gets the color of the token it's in. Shiki themes also give some tokens bold, italic, or underlined styles, which are left out.

### Languages

A language is made from a grammar imported from Shiki, which has one for each of its 200 or so languages. Every grammar a presentation imports goes into its JavaScript, and none are imported for it, so a presentation only has the ones it uses. The presentation needs `shiki` as a dependency of its own (`npm install shiki`).

Make them once, in a file of their own, like `src/languages.ts`, and import them from there in slides:

```ts
import pythonGrammar from "shiki/langs/python.mjs";
import rustGrammar from "shiki/langs/rust.mjs";
import { codeLanguage } from "presenter-code/shiki";

export const python = codeLanguage(pythonGrammar);
export const rust = codeLanguage(rustGrammar);
```

```ts
import { python } from "../languages";

const code = Code(source, { language: python });
```

A grammar is loaded into the highlighter the first time code in it is highlighted. A TextMate grammar of your own works the same way, as a list of Shiki's `LanguageRegistration`s.

A language is anything with a `name` and a `highlight(code, theme)` that returns the code's lines, each a list of `{ char, color }`. So another highlighter works too, without Shiki.

### Themes

A theme decides the colors of the code's tokens. It also gives the editor's colors, unless they're set: the background, the plain text color, line numbers, the caret, the focus highlight, which is the theme's selection color, and the window's title bar. So a theme changes the whole block, as it changes all of VS Code.

The default is GitHub Dark. For another, import it from Shiki and make it with `codeTheme()`, in the same file as the languages:

```ts
import oneDarkProTheme from "shiki/themes/one-dark-pro.mjs";
import { codeTheme } from "presenter-code/shiki";

export const oneDarkPro = codeTheme(oneDarkProTheme);
```

```ts
const code = Code(source, { language: python, theme: oneDarkPro });
```

A VS Code theme's JSON works too, with its `name`. Any color around the code can still be set on its own, like `backgroundColor` or `focus: { color }`, or in the theme with `editor`:

```ts
codeTheme({ editor: { background: Color("#000000"), selection: Color("#333366") } }); // the default theme
codeTheme(oneDarkProTheme, { editor: { background: Color("#000000") } });
```

Those colors are `background`, `foreground` (plain text), `lineNumber`, `caret`, `selection` (the focus highlight), `titleBar`, and `title`.

### When code changes

Every version of the code is highlighted as a whole, and characters take their colors from the version they're in:

- **Typing:** a typed character appears in the color it has in the finished code. Characters that stay take their new colors when each edit finishes, as an editor highlights after a change. In between, colors are those of the finished code, not those of the half-typed code: a half-typed string doesn't turn everything after it into a string.
- **`replace`, `insert`, and `remove`:** the result is highlighted. Without a language, code keeps its colors, and what's typed is the plain color.
- **Moves and morphs:** moving code keeps its old colors while it travels, and takes its new ones when it lands.
- **Focus:** dimming fades each character's color, so code keeps its colors outside the focus.

### Changing colors

A theme's `recolor` rules color some of the code, after it's highlighted:

```ts
import { Color } from "presenter";
import { codeTheme } from "presenter-code/shiki";

export const highlighted = codeTheme({
  recolor: [
    // Every whole word "fibonacci", wherever it is
    { word: "fibonacci", color: Color("#ffd33d") },
    // "def" where it's a keyword, and not in a string or comment
    { word: "def", scope: "storage.type", color: Color("#56d364") },
    // Every number
    { scope: "constant.numeric", color: Color("#ffab70") },
  ],
});
```

- **`word`** matches whole words: "fib" doesn't match in "fibonacci".
- **`scope`** is a TextMate scope. It matches the scopes that start with it, so `string` matches `string.quoted.single.python`, and a character's outer scopes too, so `string` is everything in a string, quotes included.
- **Both** match the word only where all of it is in the scope.
- **Order:** rules apply in order, so a later rule wins where two match.

`codeTheme({ recolor })` changes the default theme. To change another, pass it first: `codeTheme(oneDarkProTheme, { recolor })`. Without Shiki, `{ ...DEFAULT_CODE_THEME, recolor }` works for `word` rules, since only a language from `codeLanguage()` gives code scopes.

To find a scope, list the code's tokens:

```ts
import { codeTokens } from "presenter-code/shiki";

console.table(codeTokens(source, python));
```

Each row is a piece of a line, with its innermost `scope`, all its `scopes` from outermost in, and its `color`, after any `recolor` if you pass the theme as a third argument.

Other ways to change colors:

- **Change a theme's scopes:** a copy of a Shiki theme with other `tokenColors`, and its own `name`, recolors every token with that scope.
- **Change a grammar:** a grammar decides which scope each token gets. To color something the grammar doesn't know, like a library's own keywords, use a grammar that knows it, or one that extends the built-in grammar, under a new name.
- **Plain text:** `language: null` uses the theme's plain color for everything.
- **Colored code:** lines of `{ char, color }` set every character's color.

### Dependencies

`shiki` is an optional peer dependency: a presentation that highlights code adds it, and one that doesn't can leave it out. Highlighting uses Shiki's JavaScript regular expression engine, which needs no WebAssembly, so it works synchronously everywhere.

Each grammar adds its own size to a presentation: Python's is 77 KB, TypeScript's 190 KB, and C++'s 850 KB, with the grammars it embeds. Shiki's highlighter is about 190 KB.

## Fonts

`fontFamily` can be any monospace font. `Code` and `Terminal` measure it as they're drawn, to line up the caret, focus, and moving code, and measure it again once a web font loads.

The default is Menlo, Consolas, DejaVu Sans Mono, or Courier New, whichever the system has first. For a presentation that looks the same everywhere, load a font of its own.

To use a font for a whole presentation, [wrap `Code` and `Terminal`](../README.md#your-own-defaults).

## How it works

A `Code` is one computed object, made with Presenter.js's `defineObject`: an object with properties, and a function that draws it from them. This section explains how, for changing it or understanding what it can and can't do.

### Presenter.js, briefly

- **Objects are plain data.** Nothing changes them: an animation says what an object becomes, and Presenter works out what its properties are at any moment.
- **`defineObject({ type, defaults, draw })`** defines a kind of object. To draw a frame, Presenter works out the object's properties at that moment and calls `draw(object, ctx)`, which returns simpler objects, like `Text` and `Path`. `ctx.transition(key)` says whether a property is partway through an animation: what it's going from and to, and how far along it is.
- **`Animate(object, props, { interpolators })`.** For a moment partway through, Presenter works out a proportion `p`, after easing, and then each prop's value with the first interpolator whose `check` accepts it. Custom interpolators come first. At the end, the object has exactly the `props`, without calling any interpolator.

### The files

| File                       | What it has                                                                         |
| -------------------------- | ----------------------------------------------------------------------------------- |
| `block.ts`                 | The computed object: its properties, and how it's drawn from them.                  |
| `chrome.ts`                | Draws the background and window.                                                    |
| `view.ts`                  | What `Code` and `Terminal` share: keeps track of a block, and makes its animations. |
| `plan.ts`, `typing.ts`     | Plan an edit's moves, morphs, and typing.                                           |
| `timeline.ts`              | What the text and caret are at each moment of an edit.                              |
| `focus.ts`, `shapes.ts`    | What's in focus, how much the rest is dimmed, and the highlights' shapes.           |
| `document.ts`, `target.ts` | Rows of characters, and finding text in them.                                       |
| `defaults.ts`              | The default font and themes.                                                        |
| `diff.ts`                  | What's different between two versions, and what moved.                              |
| `Code.ts`                  | What's particular to code: its options, and which edits each method makes.          |
| `terminal/`                | What's particular to terminals.                                                     |
| `highlight.ts`, `shiki.ts` | What a language and a theme are, and making them with Shiki.                        |

### The block

A block's properties say everything about how it looks at a moment: `text`, `focus`, `caret`, `lines`, `cols`, and `scrollTop`, and its look, like `fontSize` and `backgroundColor`. Positions are in lines and columns, and `draw` turns them into pixels, so any size can change at any time.

`draw` only depends on the properties. It draws the background, then line numbers, highlights, each line that's in view, and the caret. Nothing is kept from one frame to the next.

The text is rows of characters. Each character has its color and a unique id, and each row has an id, which stay the same as other text is added, removed, and moved around them.

### An edit

Every edit, whether typed, moved, or morphed, is planned as a timeline, then made into one `Animate` of the block:

1. **Diff.** The old and new code are compared line by line, ignoring indentation, then token by token between the lines that match. Each difference becomes a hunk: delete some characters at an offset, then insert some text.
2. **Moves.** Lines and text that moved are rearranged first, into an in-between version with the same characters as the old code, in new places. What's left to diff is from that version to the new one. The move is planned as pieces of code that fly from where each character was to where it goes, and rows that slide.
3. **Typing.** The hunks are played a keystroke at a time on a copy of the document. Each keystroke records the rows at that time, which rows slide, and where the caret is. Rows are never changed once they're made, so a keystroke makes a new row only for the line it changes, and shares the rest.
4. **Animation.** The `Animate`'s props are how the block ends up. Its interpolator turns `p` into a time and looks up the text, caret, size, and scroll in the timeline.

That's how one build can type a hundred characters, slide lines, and move a function with a single animation: `draw` gets the text as it is at that moment, and doesn't know that an edit is happening, except for code that's flying.

### The focus

The `focus` property is a list of spots, each with the ids of its characters and how its highlight looks, and how much to dim the rest. `focus` animates it from one list to another, and `draw` uses `ctx.transition("focus")` to blend them: a spot that's in both lists stays, one that's changed moves, and others fade in or out.

Spots are found by their characters' ids in the text as it is at that moment. So the focus follows its code during an edit without the edit knowing about it, and both can be animated in one build. If a spot's code is gone, the text says how long ago it was deleted, and its highlight fades out from then.

A highlight's shape is a stack of bands, one for each line. To move from one shape to another, both are cut into the same number of thinner bands, and each pair is blended. Morphing an SVG path directly makes very different shapes wander through blobs, but blending bands keeps it a stack of lines that slides and stretches.

Dimming fades the alpha of each character's color, rather than the opacity of a whole row, so one row can be partly in focus.

### What it relies on in Presenter.js

- **Interpolators get the proportion after easing.** A timeline is indexed by time, so an edit's animation uses `Easing.LINEAR`.
- **An animation ends as its props, not its interpolator's last value.** So the props must be exactly the end of the timeline. An edit's timeline also starts from how the block is after the slide's earlier animations, which Presenter only knows when it draws. So a `Code` keeps its own record, which is why its methods must be called in order, and why a `Code` belongs to one slide.
- **Animations of different properties of one object combine.** That's what lets an edit, a focus, and a scroll share a build.

## Limitations

- While code moves between lines, it passes over the code in its way. It steps aside and fades, but they still cross.
- While typing, colors are those of the finished code, not of the half-typed code.
- Moving code takes its new colors when it lands.
- Characters that aren't as wide as the rest, like Chinese characters, put the caret and focus off for the rest of their line. Emoji count as two columns, which is close to their width.
- Small moves, like a single `+`, are typed instead.
- Edits of one `Code` can't overlap in time. Make one edit with `to()` instead of two in one build. An edit can overlap with a focus, a scroll, or an animation of the block itself, and with edits of other `Code`s.
