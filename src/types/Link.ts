/** Where a link goes: a web address, like `"https://presenter.js.org"`, or another slide. */
export type Link = string | SlideLink;

export interface SlideLink {
  /** The slide's title, or its index, starting at 0. */
  readonly slide: string | number;
  /** The build to go to. By default, it's 0, which is before the slide's first build. */
  readonly build?: number;
}
