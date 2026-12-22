/** Types for what `presenter()` from "presenter/vite" lets a presentation import. */
declare module "*.md" {
  import type { Slide } from "presenter";

  const slides: Slide[];
  export default slides;
}
