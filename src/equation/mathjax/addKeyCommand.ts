import type { MmlNode } from "@mathjax/src/js/core/MmlTree/MmlNode.js";
import type * as ConfigurationModule from "@mathjax/src/js/input/tex/Configuration.js";
import type TexParser from "@mathjax/src/js/input/tex/TexParser.js";
import type * as TokenMapModule from "@mathjax/src/js/input/tex/TokenMap.js";

import { KEYS_ATTRIBUTE } from "./getEquationLayout";

/** The name of the LaTeX package that has Presenter.js's own commands. */
export const PRESENTER_PACKAGE = "presenter";

let lastId = 0;

/**
 * Adds `\key{name}{...}` to MathJax, which names part of an equation so that it can be matched with
 * part of another one. It doesn't change how the equation looks.
 */
export function addKeyCommand(
  Configuration: typeof ConfigurationModule.Configuration,
  CommandMap: typeof TokenMapModule.CommandMap,
): void {
  function parseKey(parser: TexParser): void {
    const command = parser.currentCS;
    const name = parser.GetArgument(command).trim();
    const content: MmlNode = parser.ParseArg(command);
    const key = `${name}#${++lastId}`;
    // Several elements are marked separately, since putting them in one could change the space
    // around them. An exponent or subscript has to be one element, though, and what already has one
    // is put in an element so that another can follow it, like \key{a}{x^2}^3.
    const isScript = parser.stack.Top().isKind("subsup");
    const hasScript = content.isKind("msubsup") || content.isKind("munderover");
    const nodes = hasScript
      ? [parser.create("node", "mrow", [content])]
      : !content.isInferred
        ? [content]
        : isScript
          ? [parser.create("node", "mrow", content.childNodes)]
          : content.childNodes;
    for (const node of nodes) {
      const innerKeys = node.attributes.get(KEYS_ATTRIBUTE) as string | undefined;
      node.attributes.set(KEYS_ATTRIBUTE, innerKeys === undefined ? key : `${key}\n${innerKeys}`);
      parser.Push(node);
    }
  }

  const macros = `${PRESENTER_PACKAGE}-macros`;
  new CommandMap(macros, { key: parseKey });
  Configuration.create(PRESENTER_PACKAGE, { handler: { macro: [macros] } });
}
