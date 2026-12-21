/** The audience, remote and admin pages, built into single HTML files when Presenter.js is built. */
declare module "virtual:presenter-live-pages" {
  const pages: { readonly audience: string; readonly remote: string; readonly admin: string };
  export default pages;
}
