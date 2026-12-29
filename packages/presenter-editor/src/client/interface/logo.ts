const SLIDE =
  "M-374 -320L374 -320Q430 -320 430 -264L430 264Q430 320 374 320L-374 320Q-430 320 -430 264L-430 -264Q-430 -320 -374 -320Z";
const BRACE =
  "M 0 0 L 0 42 C 10 42 18 43.7 23.6 46.9 C 29.3 50.2 31.7 56.6 30.9 66.3 L 25.8 122.7 C 24.4 136.9 25.8 148.5 29.9 157.3 C 33.9 166 40 172.8 48.3 177.4 C 56.6 182.1 66.3 185.3 77.5 187.3 C 65.6 189.3 55.6 192.6 47.4 197.2 C 39.2 201.8 33.2 208.4 29.4 217.1 C 25.7 225.7 24.4 237.3 25.8 251.8 L 30.9 308.2 C 31.7 317.9 29.3 324.4 23.6 327.6 C 18 330.9 10 332.5 0 332.5 L 0 374.5 C 30.6 374.5 52.1 369.2 64.5 358.6 C 76.8 347.9 81.8 329.7 79.5 304 L 74.5 249.4 C 73.6 239.7 75 232.1 78.8 226.6 C 82.5 221.1 87.9 217.3 95.1 215.1 C 102.3 212.8 110.7 211.7 120.1 211.7 L 120.1 162.8 C 110.8 162.8 102.5 161.7 95.3 159.5 C 88.1 157.2 82.6 153.4 78.8 147.9 C 75.1 142.4 73.6 134.8 74.5 125.2 L 79.5 70.9 C 81.9 44.6 77 26.3 64.5 15.8 C 52.1 5.3 30.6 0 0 0 Z";

/**
 * The Presenter.js logo, as it is on presenter.js.org, where presenter-docs draws it. The slide at the
 * back is lighter on dark backgrounds.
 */
export const LOGO_SVG = `<svg viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
  <g transform="translate(512 512) scale(1.06)">
    <path d="${SLIDE}" transform="rotate(7)" fill="light-dark(#1f4fae, #6f9bff)" />
    <path d="${SLIDE}" transform="rotate(-7)" fill="#3481ff" />
    <g transform="rotate(-7)" fill="#ffffff">
      <path d="${BRACE}" transform="translate(64 -220) scale(1.1749)" />
      <path d="${BRACE}" transform="translate(-64 -220) scale(-1.1749 1.1749)" />
    </g>
  </g>
</svg>`;
