import ClipperLib from 'clipper-lib';
import { GRID, type Glyph, type Point, type Settings, type Stroke } from '../model.ts';

export const EM = 1024;
export const SCALE = EM / GRID;
export type Contour = ClipperLib.Path;
export type InkContour = (ClipperLib.IntPoint & { control?: true })[];
const { Clipper, ClipperOffset, PolyType, ClipType, JoinType, EndType, PolyFillType } = ClipperLib;
const unit = (x: number) => Math.round(x * SCALE);

export function segmentEnds(path: Stroke) {
  const { points, closed } = path;
  return points.flatMap((start, i) => {
    if (start.control || (!closed && i === points.length - 1)) return [];
    const next = points[(i + 1) % points.length];
    const control = next.control ? next : null;
    const end = control ? points[(i + 2) % points.length] : next;
    return [{ start, end, control, i }];
  });
}

const pair = (p: Point) => p.x + ' ' + p.y;
export function segmentD(start: Point, end: Point, control?: Point | null) {
  return 'M' + pair(start) + (control ? 'Q' + pair(control) + ' ' : 'L') + pair(end);
}
export function pathD(path: Stroke) {
  if (!path.points.length) return '';
  return 'M' + pair(path.points[0]) + segmentEnds(path).map(({ control, end }) =>
    (control ? 'Q' + pair(control) + ' ' : 'L') + pair(end)).join('') + (path.closed ? 'Z' : '');
}

// Subdivide each quadratic until its chord deviates by less than half a font unit.
function flatten(path: Stroke): Contour {
  const result: Contour = [];
  const add = (x: number, y: number) => {
    const X = unit(x), Y = unit(y);
    if (result.at(-1)?.X !== X || result.at(-1)?.Y !== Y) result.push({ X, Y });
  };
  for (const { start: a, control: b, end: c } of segmentEnds(path)) {
    add(a.x, a.y);
    if (!b) continue;
    const magnitude = Math.hypot(a.x - 2*b.x + c.x, a.y - 2*b.y + c.y);
    const steps = Math.ceil(Math.sqrt(magnitude * SCALE / 2));
    for (let i = 1; i < steps; i++) {
      const t = i/steps, s = 1-t;
      add(s*s*a.x + 2*t*s*b.x + t*t*c.x, s*s*a.y + 2*t*s*b.y + t*t*c.y);
    }
  }
  if (!path.closed) {
    const last = path.points.at(-1)!;
    add(last.x, last.y);
  }
  return result;
}

const cache = new WeakMap<Glyph, { key: string; contours: Contour[] }>();

// Resolve the ink in integer font units. Coordinates are still y-down here.
// Clipper supplies clockwise outers and opposite holes.
export function outlines(glyph: Glyph, settings: Settings): Contour[] {
  const key = settings.strokeWidth + ':' + settings.cap;
  const cached = cache.get(glyph);
  if (cached?.key === key) return cached.contours;
  const clip = new Clipper();
  let subtract = false;
  for (const path of glyph.paths) {
    const points = flatten(path);
    if (path.kind === 'stroke') {
      const cap = path.cap ?? settings.cap;
      const offset = new ClipperOffset(2.5, 0.4);
      const end = path.closed ? EndType.etClosedLine :
        cap === 'round' ? EndType.etOpenRound : cap === 'square' ? EndType.etOpenSquare : EndType.etOpenButt;
      offset.AddPath(points, cap === 'round' ? JoinType.jtRound : JoinType.jtMiter, end);
      const expanded: Contour[] = [];
      offset.Execute(expanded, (path.width ?? settings.strokeWidth) * SCALE / 2);
      clip.AddPaths(expanded, PolyType.ptSubject, true);
    } else {
      if (!Clipper.Orientation(points)) points.reverse();
      const cut = path.kind === 'cutout';
      if (cut) subtract = true;
      clip.AddPath(points, cut ? PolyType.ptClip : PolyType.ptSubject, true);
    }
  }
  const result: Contour[] = [];
  clip.Execute(subtract ? ClipType.ctDifference : ClipType.ctUnion, result, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
  cache.set(glyph, { key, contours: result });
  return result;
}

// Clipper can rotate a contour and discard redundant collinear points. Match
// its entire directed boundary, never just a point count, area or bounding box.
function boundaryKey(ring: Contour) {
  const vertices = ring.filter((p, i) => {
    const a = ring.at(i - 1)!, b = ring[(i + 1) % ring.length];
    return (p.X - a.X) * (b.Y - p.Y) !== (p.Y - a.Y) * (b.X - p.X);
  });
  if (vertices.length < 3) return '';
  let start = 0;
  for (let i = 1; i < vertices.length; ++i) {
    const p = vertices[i], first = vertices[start];
    if (p.X < first.X || (p.X === first.X && p.Y < first.Y)) start = i;
  }
  return vertices.slice(start).concat(vertices.slice(0, start)).map(p => p.X + ',' + p.Y).join('|');
}

const inkCache = new WeakMap<Contour[], InkContour[]>();

/** Preserve the original quadratic controls on intact fills and counters.
 * Expanded strokes and boundaries changed by a boolean operation retain the
 * polygon result. The canvas, SVG previews, TTF and WOFF share this decision.
 */
export function inkContours(glyph: Glyph, settings: Settings): InkContour[] {
  const contours = outlines(glyph, settings);
  const cached = inkCache.get(contours);
  if (cached) return cached;
  const curves = new Map<string, InkContour>();
  for (const path of glyph.paths) {
    if (path.kind === 'stroke' || !path.points.some(p => p.control)) continue;
    const flat = flatten(path);
    const reverse = Clipper.Orientation(flat) === (path.kind === 'cutout');
    if (reverse) flat.reverse();
    const key = boundaryKey(flat);
    if (!key) continue;
    // Reverse around the first anchor. A final closing control must not
    // become the starting point.
    const source = path.points.map(p => ({ X: unit(p.x), Y: unit(p.y), control: p.control }));
    curves.set(key, reverse ? [source[0], ...source.slice(1).reverse()] : source);
  }
  const ink = curves.size ? contours.map(p => curves.get(boundaryKey(p)) ?? p) : contours;
  inkCache.set(contours, ink);
  return ink;
}

export function outlineD(glyph: Glyph, settings: Settings): string {
  return inkContours(glyph, settings).map(path => {
    if (!path.some(p => p.control)) return 'M' + path.map(p => p.X / SCALE + ' ' + p.Y / SCALE).join('L') + 'Z';
    const points = path.map(p => ({ x: p.X / SCALE, y: p.Y / SCALE, control: p.control }));
    return pathD({ points, closed: true, kind: 'fill' });
  }).join('');
}

export function horizontalBounds(glyph: Glyph, settings: Settings) {
  const contours = outlines(glyph, settings);
  if (!contours.length) return null;
  let left = Infinity, right = -Infinity;
  for (const contour of contours) {
    for (const p of contour) {
      left = Math.min(left, p.X / SCALE);
      right = Math.max(right, p.X / SCALE);
    }
  }
  return { left, right };
}

/** Center the ink with 1.5 cells of side bearing where the grid permits it. */
export function fitSpacing(glyph: Glyph, settings: Settings) {
  const bounds = horizontalBounds(glyph, settings);
  if (!bounds) return glyph;
  const xs = glyph.paths.flatMap(p => p.points.map(pt => pt.x));
  const shift = Math.max(-Math.min(...xs), Math.min(GRID - Math.max(...xs), 1.5 - bounds.left));
  const paths = glyph.paths.map(path => ({
    ...path, points: path.points.map(p => ({ ...p, x: Number((p.x + shift).toFixed(6)) })),
  }));
  const advance = Math.min(48, bounds.right + shift + 1.5);
  return { ...glyph, paths, advance: Math.round(advance * SCALE) / SCALE };
}

export function glyphSvg(glyph: Glyph, settings: Settings, centered = true) {
  const bounds = horizontalBounds(glyph, settings);
  const width = Math.max(GRID, bounds ? bounds.right - bounds.left : 0, centered ? 0 : glyph.advance);
  const left = centered && bounds ? (bounds.left + bounds.right - width) / 2 : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} 0 ${width} ${GRID}" aria-hidden="true"><path fill="currentColor" d="${outlineD(glyph, settings)}"/></svg>`;
}
