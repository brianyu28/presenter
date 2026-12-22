/** One line's part of a highlight: a box that touches the boxes above and below it. */
export interface Band {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

/** Splits bands into `count` thinner ones, so two shapes can blend band by band. */
function resampleBands(bands: readonly Band[], count: number): Band[] {
  const result: Band[] = [];
  for (let i = 0; i < count; i++) {
    const source = Math.floor((i * bands.length) / count);
    const band = bands[source]!;
    const first = Math.ceil((source * count) / bands.length);
    const last = Math.ceil(((source + 1) * count) / bands.length) - 1;
    const height = (band.bottom - band.top) / (last - first + 1);
    result.push({
      ...band,
      top: band.top + height * (i - first),
      bottom: band.top + height * (i - first + 1),
    });
  }
  return result;
}

/** A shape partway between two others, so a highlight slides and stretches into its new shape. */
export function blendBands(a: readonly Band[], b: readonly Band[], p: number): Band[] {
  const count = Math.max(a.length, b.length);
  const from = resampleBands(a, count);
  const to = resampleBands(b, count);
  const mix = (x: number, y: number) => x + (y - x) * p;
  return from.map((band, i) => ({
    top: mix(band.top, to[i]!.top),
    bottom: mix(band.bottom, to[i]!.bottom),
    left: mix(band.left, to[i]!.left),
    right: mix(band.right, to[i]!.right),
  }));
}

/** An SVG path around a stack of bands, with rounded corners. */
export function bandsPath(bands: readonly Band[], radius: number): string {
  const first = bands[0]!;
  const last = bands.at(-1)!;
  const points: [number, number][] = [
    [first.left, first.top],
    [first.right, first.top],
  ];
  for (let i = 0; i < bands.length - 1; i++) {
    points.push([bands[i]!.right, bands[i]!.bottom], [bands[i + 1]!.right, bands[i]!.bottom]);
  }
  points.push([last.right, last.bottom], [last.left, last.bottom]);
  for (let i = bands.length - 1; i > 0; i--) {
    points.push([bands[i]!.left, bands[i]!.top], [bands[i - 1]!.left, bands[i]!.top]);
  }
  return roundedPolygon(simplify(points), radius);
}

/** Removes repeated points, and points in the middle of a straight edge. */
function simplify(points: [number, number][]): [number, number][] {
  const unique = points.filter((p, i) => {
    const q = points[(i + points.length - 1) % points.length]!;
    return Math.abs(p[0] - q[0]) > 0.01 || Math.abs(p[1] - q[1]) > 0.01;
  });
  return unique.filter((p, i) => {
    const a = unique[(i + unique.length - 1) % unique.length]!;
    const b = unique[(i + 1) % unique.length]!;
    const cross = (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]);
    return Math.abs(cross) > 0.01;
  });
}

/** An SVG path around a polygon, with corners rounded by up to `radius`. */
function roundedPolygon(points: [number, number][], radius: number): string {
  if (points.length < 3) {
    return "M 0 0";
  }
  const n = points.length;
  const commands: string[] = [];
  for (let i = 0; i < n; i++) {
    const p = points[i]!;
    const a = points[(i + n - 1) % n]!;
    const b = points[(i + 1) % n]!;
    const da = Math.hypot(a[0] - p[0], a[1] - p[1]);
    const db = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const r = Math.min(radius, da / 2, db / 2);
    const start = [p[0] + ((a[0] - p[0]) * r) / da, p[1] + ((a[1] - p[1]) * r) / da];
    const end = [p[0] + ((b[0] - p[0]) * r) / db, p[1] + ((b[1] - p[1]) * r) / db];
    commands.push(`${i === 0 ? "M" : "L"} ${start[0]!.toFixed(2)} ${start[1]!.toFixed(2)}`);
    commands.push(
      `Q ${p[0].toFixed(2)} ${p[1].toFixed(2)} ${end[0]!.toFixed(2)} ${end[1]!.toFixed(2)}`,
    );
  }
  return commands.join(" ") + " Z";
}
