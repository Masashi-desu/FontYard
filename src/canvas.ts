import { GRID, type Glyph, type Point, type Settings, type Stroke } from './model.ts';
import { outlineD, pathD, segmentD, segmentEnds } from './font/geometry.ts';
import { gridLines } from './grid.ts';

export type Shape = 'rectangle' | 'ellipse';
export type Tool = 'select' | 'pen' | 'fill' | 'erase' | Shape;
export type Selection = { path: number; segment?: number; point?: number };
export const POINT_RADIUS = 8;
export type CanvasState = {
  glyph: Glyph;
  settings: Settings;
  tool: Tool;
  draft: Point[];
  cursor?: Point;
  selected?: Selection;
  grid: number;
  showPaths: boolean;
  width: number;
  pen: Pick<Stroke, 'width' | 'cap'>;
};

function board(settings: Settings, glyph: Glyph, grid: number, width: number) {
  const { advance } = glyph;
  const s = GRID / width;
  const label = (x: number, y: number, text: string | number, anchor = 'middle') =>
    `<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="${10*s}" dominant-baseline="central">${text}</text>`;
  const parts: string[] = [];
  if (advance < GRID) parts.push(`<rect class="beyond" x="${advance}" width="${GRID - advance}" height="32"/>`);
  const ink = `<path class="ink" d="${outlineD(glyph, settings)}"/>`;
  // In a close-up the stroke can fill the viewport. Keep the grid visible across it.
  const overInk = grid && width / GRID >= 60;
  if (overInk) parts.push(ink);
  if (grid) {
    parts.push(`<g class="ruler${overInk ? ' over-ink' : ''}" data-cells="${grid}">`, gridLines(grid));
    for (let i = 0; i <= GRID; i += 4) {
      parts.push(label(i, -14*s, i), label(-15*s, i, i));
    }
    parts.push('</g>');
  }
  const guide = (at: number, name: string, className: string) =>
    `<g class="${className}"><path d="M0 ${at} H32"/>${width > 320 ? label(32 + 8*s, at, name, 'start') : ''}</g>`;
  parts.push(guide(settings.capLine, 'Cap', 'guide'), guide(settings.xLine, 'x', 'guide'), guide(settings.baseline, 'Base', 'guide baseline'));
  if (advance <= GRID) parts.push(`<path class="guide advance" d="M${advance} 0 V32"/>`);
  if (!overInk) parts.push(ink);
  return parts.join('');
}

export function canvasMarkup({ glyph, settings, tool, draft, cursor, selected, grid, showPaths, width, pen }: CanvasState) {
  const s = GRID / Math.max(1, width);
  const parts: string[] = [board(settings, glyph, grid, width)];
  const dot = (point: Point, idx: number, active: boolean, path?: number, muted = false) => {
    const cls = 'anchor' + (point.control ? ' control' : '') + (active ? ' active' : '');
    const r = s * (muted ? 3 : active ? 5 : 4);
    parts.push(`<circle class="${cls}" cx="${point.x}" cy="${point.y}" r="${r}"/>`);
    if (path !== undefined && tool === 'select') {
      parts.push(`<circle class="hit" data-path="${path}" data-point="${idx}" cx="${point.x}" cy="${point.y}" r="${s*POINT_RADIUS}"/>`);
    }
  };
  if (tool === 'select' || tool === 'erase' || tool === 'fill') {
    glyph.paths.forEach((path, index) => {
      const stroke = path.kind === 'stroke';
      const hitWidth = Math.max(s * 12, stroke ? (path.width ?? settings.strokeWidth) : 0);
      const fill = !stroke || tool === 'fill' && path.closed;
      parts.push(`<path class="hit" data-path="${index}" d="${pathD(path)}" fill="${fill ? 'transparent' : 'none'}" stroke="transparent" stroke-width="${hitWidth}"/>`);
    });
  }
  const active = tool === 'select' ? selected : undefined;
  const drawPath = (stroke: Stroke, path: number) => {
    const muted = path !== active?.path;
    const point = muted ? undefined : active?.point;
    parts.push(`<g class="path-overlay${muted ? ' unselected' : ''}">`);
    if (grid && point !== undefined) {
      const { x, y } = stroke.points[point];
      parts.push(`<path class="crosshair" d="M${x} 0V${GRID}M0 ${y}H${GRID}"/>`);
    }
    if (muted) parts.push(`<path class="axis" d="${pathD(stroke)}"/>`);
    for (const { start, end, control, i } of segmentEnds(stroke)) {
      if (control) parts.push(`<path class="handle" d="M${start.x} ${start.y}L${control.x} ${control.y}L${end.x} ${end.y}"/>`);
      if (muted) continue;
      const d = segmentD(start, end, control);
      parts.push(`<path class="axis${i === active?.segment ? ' chosen' : ''}" d="${d}"/>`,
        `<path class="hit" data-path="${path}" data-segment="${i}" d="${d}" stroke="transparent" fill="none" stroke-width="${s*11}"/>`);
    }
    stroke.points.forEach((p, i) => dot(p, i, i === point, path, muted));
    parts.push('</g>');
  };
  if (showPaths) {
    glyph.paths.forEach((p, i) => { if (i !== active?.path) drawPath(p, i); });
  }
  if (active && glyph.paths[active.path]) drawPath(glyph.paths[active.path], active.path);
  if (tool === 'pen') {
    if (draft.length) {
      const points = [...draft];
      if (cursor) points.push(cursor);
      const shape = points.map(p => p.x + ',' + p.y).join(' ');
      const path = `M${shape}`;
      parts.push(`<path class="draft-ink" stroke-width="${pen.width ?? settings.strokeWidth}" stroke-linecap="${pen.cap ?? settings.cap}" d="${path}"/><path class="axis" d="${path}"/>`);
      draft.forEach((p, i) => dot(p, i, i === 0));
    }
    if (cursor) parts.push(`<circle class="cursor-dot" cx="${cursor.x}" cy="${cursor.y}" r="${4*s}"/>`);
  }
  return parts.join('');
}

// Fine subdivisions can put several points inside a single pointer target.
export function nearestPoint(glyph: Glyph, p: Point, radius: number, showPaths: boolean, selected?: Selection) {
  let best: { path: number; point: number } | undefined;
  let distance = radius * radius;
  glyph.paths.forEach((stroke, path) => {
    if (!showPaths && path !== selected?.path) return;
    stroke.points.forEach(({ x, y }, point) => {
      const d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < distance || (d === distance && (!best || path === selected?.path))) {
        best = { path, point };
        distance = d;
      }
    });
  });
  return best;
}

export function shapePoints(type: Shape, start: Point, end: Point, constrain: boolean) {
  const dx = end.x - start.x, dy = end.y - start.y;
  if (!dx || !dy) return [];
  const size = Math.min(Math.abs(dx), Math.abs(dy));
  const width = constrain ? size * Math.sign(dx) : dx;
  const height = constrain ? size * Math.sign(dy) : dy;
  if (type === 'rectangle') {
    return [start, { x: start.x + width, y: start.y }, { x: start.x + width, y: start.y + height },
      { x: start.x, y: start.y + height }];
  }
  // Eight quadratic arcs, with controls at intersections of adjacent tangents.
  const points: Point[] = [];
  for (let i = 0; i < 16; i++) {
    const angle = i * Math.PI / 8;
    const scale = i % 2 ? 1 / Math.cos(Math.PI/8) : 1;
    const x = start.x + width / 2 * (1 + Math.cos(angle)*scale);
    const y = start.y + height / 2 * (1 + Math.sin(angle)*scale);
    const point: Point = { x: Number(x.toFixed(5)), y: Number(y.toFixed(5)) };
    if (i % 2) point.control = true;
    points.push(point);
  }
  return points;
}

export function snapped(p: Point, step: number): Point {
  const scale = step ? 1 / step : 100;
  const snap = (v: number) => Math.min(GRID, Math.max(0, Math.round(v * scale) / scale));
  return { x: snap(p.x), y: snap(p.y) };
}

export function movePath(path: Stroke, dx: number, dy: number, point?: number): Stroke {
  const targets = point === undefined ? path.points : [path.points[point]];
  const bound = (value: number, vals: number[]) => Math.max(-Math.min(...vals), Math.min(value, GRID - Math.max(...vals)));
  const x = bound(dx, targets.map(p => p.x)), y = bound(dy, targets.map(p => p.y));
  return { ...path, points: path.points.map((p, i) => point !== undefined && i !== point ? p :
    { ...p, x: x ? Number((p.x + x).toFixed(10)) : p.x, y: y ? Number((p.y + y).toFixed(10)) : p.y }) };
}

export function toggleCurve(path: Stroke, i: number) {
  const points = [...path.points];
  const a = points[i], b = points[(i + 1) % points.length];
  if (b.control) points.splice(i + 1, 1);
  else {
    const dx = b.x - a.x, dy = b.y - a.y;
    const mid = { x: (a.x + b.x)/2, y: (a.y + b.y)/2 };
    const candidate = (k: number) => ({ x: mid.x + dy*k, y: mid.y - dx*k, control: true as const });
    let control = candidate(.25);
    if (control.x < 0 || control.y < 0 || control.x > GRID || control.y > GRID) control = candidate(-.25);
    points.splice(i + 1, 0, { ...snapped(control, 0), control: true });
  }
  return { ...path, points };
}

/** Split at t = 1/2 using de Casteljau, preserving the entire quadratic. */
export function splitSegment(path: Stroke, index: number) {
  const segment = segmentEnds(path).find(s => s.i === index);
  if (!segment) return;
  const { start, control, end } = segment;
  const points = [...path.points];
  const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  if (control) {
    const left = mid(start, control), right = mid(control, end);
    points.splice(index + 1, 1, { ...left, control: true }, mid(left, right), { ...right, control: true });
  } else points.splice(index + 1, 0, mid(start, end));
  return { stroke: { ...path, points }, point: index + (control ? 2 : 1) };
}

export function removePoint(path: Stroke, i: number): Stroke | undefined {
  const { points, closed } = path;
  const keep = points.filter((p, j) => {
    if (j === i) return false;
    if (!p.control) return true;
    return (j + 1) % points.length !== i && j - 1 !== i;
  });
  if (keep.length < (closed ? 3 : 2)) return;
  return { ...path, points: keep };
}
