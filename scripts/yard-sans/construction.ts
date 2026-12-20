import { segmentEnds } from '../../src/font/geometry.ts';
import type { Point } from '../../src/model.ts';
import { control, draw, join, loop, point, type Outline } from './outline.ts';

// A box is one frame, optionally subdivided into equally spaced counters.
export function box(left: number, top: number, right: number, bottom: number, bars = 0) {
  const guides = [`${left} ${top} ${right} ${bottom}z`];
  for (let i = 1; i <= bars; ++i) {
    const y = top + (bottom - top) * i / (bars + 1);
    guides.push(`${left} ${y} ${right} ${y}`);
  }
  return guides.join('|');
}

const add = (p: Point, q: Point) => ({ x: p.x + q.x, y: p.y + q.y });
const delta = (p: Point, q: Point) => ({ x: p.x - q.x, y: p.y - q.y });
const times = (p: Point, m: number) => ({ x: m * p.x, y: m * p.y });
const cross = (p: Point, q: Point) => p.x * q.y - p.y * q.x;
const length = (v: Point) => Math.hypot(v.x, v.y);
const direction = (a: Point, b: Point) => times(delta(b, a), 1 / length(delta(b, a)));
const normal = (v: Point, r: number) => ({ x: -v.y * r, y: v.x * r });
const xy = (p: Point) => point(p.x, p.y);
const halfway = (a: Point, b: Point) => times(add(a, b), .5);

type Edge = {
  a: Point; b: Point; c: Point | null;
  start: Point; end: Point;
  first: number; last: number; middle: number;
};

// Draw a family of tapered sweeps. The dark verticals and light crossbars
// are held constant through a turn. Long free ends lose weight towards the tip.
function edges(guide: string, weight: number): Edge[] {
  const segments = segmentEnds({ ...draw(guide)[0], closed: false });
  return segments.map(({ start: a, end: b, control: c }, i) => {
    const start = direction(a, c ?? b), end = direction(c ?? a, b);
    const diagonal = Math.abs(a.x - b.x) > .14 && Math.abs(a.y - b.y) > .14;
    const sweep = diagonal && b.y > a.y && (c || length(delta(b, a)) > 7);
    const middle = weight / 2 * (diagonal ? 1.025 : Math.abs(start.y) > .85 ? 1.065 : .95);
    const first = sweep && i === 0 ? middle * 1.055 : middle;
    const taper = b.x < a.x ? .77 : .88;
    const last = sweep && i === segments.length - 1 ? middle * taper : middle;
    return { a, b, c, start, end, first, last, middle };
  });
}

// Intersect the two tangent lines to obtain a corner on each side. Trim
// the outside of a right shoulder to echo the kana. Limit very acute joins.
function corner(a: Edge, b: Edge, side: number, weight: number) {
  const u = a.end, v = b.start, det = cross(u, v);
  const p = normal(u, a.last * side), q = normal(v, b.first * side);
  let d = Math.abs(det) < .001
    ? times(add(p, q), .5)
    : add(p, times(u, cross(delta(q, p), v) / det));
  if (length(d) > weight) d = times(d, weight / length(d));
  const at = add(a.b, d);
  if (side * det < 0 && ((u.x === 1 && v.y === 1) || (u.y === -1 && v.x === -1))) {
    const cut = weight * .4;
    return [xy(add(at, times(u, -cut))), xy(add(at, times(v, cut)))];
  }
  return [xy(at)];
}

function border(parts: Edge[], side: number, weight: number) {
  const points: Point[] = [];
  for (const [i, e] of parts.entries()) {
    if (!i) points.push(xy(add(e.a, normal(e.start, side * e.first))));
    if (e.c) {
      const n = normal(direction(e.a, e.b), side * e.middle);
      const shift = add(normal(e.start, side * e.first), normal(e.end, side * e.last));
      const c = add(e.c, delta(times(n, 2), times(shift, .5)));
      if (c.y > 32 && i === parts.length - 1) {
        // Split the low returning hooks of 式, 成 etc. The bottom of
        // the curve fits in the em, but a single control would sit outside.
        const left = halfway(points.at(-1)!, c);
        const right = halfway(add(e.b, normal(e.end, side * e.last)), c);
        points.push(control(left.x, left.y), xy(halfway(left, right)), control(right.x, right.y));
      } else points.push(control(c.x, c.y));
    }
    if (i + 1 < parts.length) points.push(...corner(e, parts[i+1], side, weight));
    else points.push(xy(add(e.b, normal(e.end, side * e.last))));
  }
  return points;
}

function frame(guide: string, weight: number) {
  const [l, t, r, b] = guide.slice(0, -1).split(' ').map(Number);
  const x = weight * .5325, y = weight * .475, cut = weight * .4;
  return [
    loop([point(l-x,t-y), point(r+x-cut,t-y), point(r+x,t-y+cut), point(r+x,b+y), point(l-x,b+y)]),
    loop([point(l+x,t+y), point(r-x,t+y), point(r-x,b-y), point(l+x,b-y)], true),
  ];
}

export function build(guides: string, weight: number): Outline {
  const pieces = guides.split('|').flatMap(guide => {
    if (guide.endsWith('z')) return frame(guide, weight);
    const parts = edges(guide, weight);
    return [loop([...border(parts, 1, weight), ...border(parts, -1, weight).reverse()])];
  });
  return join(pieces);
}
