/** Drawing primitives for the original 32-unit Yard Sans master.
 * Coordinates describe closed contours. A bar starts another shape, ^ a counter,
 * and q precedes a quadratic control. All coordinates are absolute.
 */
import ClipperLib from 'clipper-lib';
import type { Point, Stroke } from '../../src/model.ts';
import { segmentEnds } from '../../src/font/geometry.ts';

export type Outline = Stroke[];
export type Drawing = string | Outline;
const round = (v: number) => Math.round(v * 100) / 100;
export const point = (x: number, y: number): Point => ({ x: round(x), y: round(y) });
export const control = (x: number, y: number): Point => ({ ...point(x, y), control: true });
export function loop(points: Point[], hole = false): Stroke {
  return { points, closed: true, kind: hole ? 'cutout' : 'fill' };
}
export function draw(source: Drawing): Outline {
  if (typeof source !== 'string') return source;
  return source.split('|').map(d => {
    const tokens = d.trim().replace(/^\^/, '').trim().split(/\s+/);
    const points: Point[] = [];
    for (let i = 0; i < tokens.length; ++i) {
      const token = tokens[i], previous = points.at(-1)!;
      if (token.startsWith('H')) points.push(point(+token.slice(1), previous.y));
      else if (token.startsWith('V')) points.push(point(previous.x, +token.slice(1)));
      else if (token.startsWith('L')) points.push(point(+token.slice(1), +tokens[++i]));
      else if (token.startsWith('q')) points.push(control(+token.slice(1), +tokens[++i]));
      else points.push(point(+token, +tokens[++i]));
    }
    if (points.some(p => !isFinite(p.x + p.y))) throw Error('Bad coordinate in ' + d);
    return loop(points, d.trim().startsWith('^'));
  });
}

export function transform(paths: Drawing, sx: number, sy: number, dx: number, dy: number): Outline {
  return draw(paths).map(path => ({ ...path, points: path.points.map(p =>
    ({ ...p, ...point(p.x * sx + dx, p.y * sy + dy) })) }));
}

export function oval(x: number, y: number, rx: number, ry = rx, hole = false) {
  const points: Point[] = [];
  for (let i = 0; i < 16; ++i) {
    const angle = i * Math.PI / 8, r = i % 2 ? 1 / Math.cos(Math.PI / 8) : 1;
    points.push((i % 2 ? control : point)(x + rx * Math.cos(angle) * r, y + ry * Math.sin(angle) * r));
  }
  return loop(points, hole);
}

// Join intersecting pieces during construction. The polygon operation only
// determines visibility. Keep the underlying quadratic arcs for point editing.
type Arc = { a: Point; c: Point; b: Point };
type Sample = { arc: Arc; t: number };
const scale = 10000;
const key = ({ X, Y }: ClipperLib.IntPoint) => X * 1000000 + Y;
const intPoint = (x: number, y: number) => ({ X: Math.round(x * scale), Y: Math.round(y * scale) });
const pos = ({ X, Y }: ClipperLib.IntPoint) => point(X / scale, Y / scale);
const quad = (a: number, c: number, b: number, t: number) => a * (1 - t)**2 + 2 * (1 - t) * t * c + t * t * b;
const deriv = (a: number, c: number, b: number, t: number) => 2 * ((c - a) * (1 - t) + (b - c) * t);

function parameter({ a, c, b }: Arc, p: ClipperLib.IntPoint, guess: number) {
  let t = guess;
  for (let i = 0; i < 5; ++i) {
    const dx = deriv(a.x, c.x, b.x, t), dy = deriv(a.y, c.y, b.y, t);
    const x = quad(a.x, c.x, b.x, t) - p.X / scale, y = quad(a.y, c.y, b.y, t) - p.Y / scale;
    t = Math.max(0, Math.min(1, t - (x * dx + y * dy) / (dx * dx + dy * dy || 1)));
  }
  return t;
}

function recover(ring: ClipperLib.Path, samples: Map<number, Sample>) {
  const sample = (i: number) => samples.get(key(ring[i % ring.length]));
  const start = Math.max(0, ring.findIndex(p => !samples.has(key(p))));
  const points: Point[] = [];
  for (let i = start; i < start + ring.length;) {
    const a = ring[i % ring.length], middle = sample(i + 1);
    points.push(pos(a));
    ++i;
    if (!middle) continue;
    const { arc } = middle;
    while (i < start + ring.length && sample(i)?.arc === arc) ++i;
    const b = ring[i % ring.length];
    const u = parameter(arc, a, middle.t), v = parameter(arc, b, sample(i - 1)!.t);
    // Restricted quadratic on [u,v] from its start and derivative.
    const cx = a.X / scale + (v - u) * deriv(arc.a.x, arc.c.x, arc.b.x, u) / 2;
    const cy = a.Y / scale + (v - u) * deriv(arc.a.y, arc.c.y, arc.b.y, u) / 2;
    const dx = (b.X - a.X) / scale, dy = (b.Y - a.Y) / scale;
    if (Math.abs((cx - a.X / scale) * dy - (cy - a.Y / scale) * dx) > .025 * Math.hypot(dx, dy)) {
      points.push(control(cx, cy));
    }
  }
  // Drop incidental short edges at intersections, keeping the endpoint
  // of an adjacent curve or axis-aligned segment for precise editing.
  for (let i = points.length - 1; i >= 0 && points.length > 3; --i) {
    const a = points[i], b = points[(i + 1) % points.length];
    if (a.control || b.control || Math.hypot(a.x - b.x, a.y - b.y) >= .18) continue;
    const before = points.at(i - 1)!, after = points[(i + 2) % points.length];
    const keepA = before.control || (!after.control && (a.x === before.x || a.y === before.y));
    points.splice(keepA ? (i + 1) % points.length : i, 1);
  }
  if (points[0].control) points.push(points.shift()!);
  return loop(points, !ClipperLib.Clipper.Orientation(ring));
}

export function join(source: Drawing): Outline {
  const paths = draw(source);
  if (!paths.length) return paths;
  const samples = new Map<number, Sample>();
  const clip = new ClipperLib.Clipper();
  for (const path of paths) {
    const ring: ClipperLib.Path = [];
    for (const { start: a, end: b, control: c } of segmentEnds(path)) {
      ring.push(intPoint(a.x, a.y));
      if (!c) continue;
      const arc = { a, c, b };
      const n = Math.max(4, Math.ceil(12 * Math.sqrt(Math.hypot(a.x - 2*c.x + b.x, a.y - 2*c.y + b.y))));
      for (let j = 1; j < n; ++j) {
        const t = j / n, p = intPoint(quad(a.x, c.x, b.x,t), quad(a.y, c.y, b.y,t));
        samples.set(key(p), { arc, t });
        ring.push(p);
      }
    }
    if (ClipperLib.Clipper.Orientation(ring) === (path.kind === 'cutout')) ring.reverse();
    clip.AddPath(ring, ClipperLib.PolyType.ptSubject, true);
  }
  const rings: ClipperLib.Paths = [];
  clip.Execute(ClipperLib.ClipType.ctUnion, rings, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return rings.filter(r => Math.abs(ClipperLib.Clipper.Area(r)) > .05 * scale * scale)
    .map(r => recover(r, samples))
    .sort((a,b) => Number(a.kind === 'cutout') - Number(b.kind === 'cutout'));
}
