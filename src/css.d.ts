/** Styles that the relay pages' build bundles into each page. */
declare module "*.css";

/** Styles as text, for the navigator to add to the deck's page itself. */
declare module "*.css?inline" {
  const css: string;
  export default css;
}
