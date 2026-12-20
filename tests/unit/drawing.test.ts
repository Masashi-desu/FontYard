import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { canvasMarkup, movePath, nearestPoint, removePoint, shapePoints, snapped, splitSegment, toggleCurve, type CanvasState } from '../../src/canvas.ts';
import { gridLines, gridSizes, visibleGrid, zoomForGrid } from '../../src/grid.ts';
import {
  fitSpacing, horizontalBounds, inkContours, outlineD, outlines, pathD, SCALE, segmentEnds, type Contour,
} from '../../src/font/geometry.ts';
import { defaults, glyphSchema, GRID, newGlyph, pathSchema, type Glyph, type Stroke } from '../../src/model.ts';

const rect = (from: number, to: number, kind: Stroke['kind'] = 'fill'): Stroke => ({
  kind, closed: true, points: shapePoints('rectangle', { x: from, y: from }, { x: to, y: to }, false),
});
const line: Stroke = { kind: 'stroke', closed: false, points: [{ x: 4, y: 6 }, { x: 22, y: 6 }] };
const make = (...paths: Stroke[]): Glyph => glyphSchema.parse({ ...newGlyph(79, defaults), paths });
const canvas = (override: Partial<CanvasState> = {}) => canvasMarkup({
  glyph: make(line, toggleCurve(rect(8, 22), 0), rect(12, 16, 'cutout')), settings: defaults,
  tool: 'select', pen: {}, draft: [], grid: GRID, width: 640, showPaths: false, ...override,
});
function area(path: Contour) {
  return path.reduce((sum, a, i) => {
    const b = path[(i+1) % path.length];
    return sum + a.X * b.Y - b.X * a.Y;
  }, 0) / (2 * SCALE * SCALE);
}

test('snapping and movement keep points in bounds without distorting a translated stroke', () => {
  assert.deepEqual(snapped({ x: 4.59, y: 32.5 }, .5), { x: 4.5, y: 32 });
  assert.deepEqual(snapped({ x: -4, y: 1.137 }, 0), { x: 0, y: 1.14 });
  assert.deepEqual(movePath(line, 25, -13).points, [{ x: 14, y: 0 }, { x: 32, y: 0 }]);
  assert.deepEqual(movePath(line, 1, -13, 0).points, [{ x: 5, y: 0 }, { x: 22, y: 6 }]);
  assert.equal(line.points[0].x, 4);
  assert.deepEqual(snapped({ x: 3.509, y: 29.783 }, .01), { x: 3.51, y: 29.78 });
  assert.deepEqual(snapped({ x: 3.51, y: 29.78 }, .1), { x: 3.5, y: 29.8 });
  assert.deepEqual(snapped({ x: 3.51, y: 29.78 }, .125), { x: 3.5, y: 29.75 });
  const origin = { x: 3.51, y: 29.78125 };
  assert.deepEqual(movePath({ ...line, points: [origin, line.points[1]] }, .01, 0, 0).points[0], { x: 3.52, y: 29.78125 });
});

test('all display subdivisions use the same 0..32 drawing coordinates and have a usable zoom', () => {
  for (const size of gridSizes) {
    const d = gridLines(size);
    assert.equal(d.match(/V32/g)?.length, size - 1);
    assert.equal(d.match(/H32/g)?.length, size - 1);
    assert.ok(d.includes('M' + GRID / size + ' 0V32'));
    for (const width of [240, 360, 512, 738, 1500]) {
      const shown = visibleGrid(size, width);
      assert.ok(shown <= size && size % shown === 0);
      assert.equal(visibleGrid(size, width * zoomForGrid(size, width)), size);
    }
  }
  assert.equal(visibleGrid(128, 738), 128);
  assert.equal(visibleGrid(3200, 738), 320);
  assert.match(gridLines(3200), /M3\.51 0V32/);
  assert.match(gridLines(3200), /M0 29\.78H32/);
  assert.doesNotMatch(canvas({ grid: 0 }), /class="ruler/);
});

test('all paths show editable anchors on strokes, fills and cutouts with selected handles on top', () => {
  assert.doesNotMatch(canvas(), /path-overlay|data-point/);
  const selected = { path: 0, point: 1 };
  const single = canvas({ selected });
  assert.equal(single.match(/data-point=/g)?.length, 2);
  assert.match(single, /class="crosshair" d="M22 0V32M0 6H32"/);
  assert.doesNotMatch(canvas({ selected, grid: 0 }), /crosshair/);
  const all = canvas({ selected, showPaths: true });
  assert.equal(all.match(/path-overlay unselected/g)?.length, 2);
  assert.equal(all.match(/data-point=/g)?.length, 11);
  assert.match(all, /data-path="1" data-point="1"/);
  assert.match(all, /class="anchor control"/);
  assert.match(all, /class="handle"/);
  assert.ok(all.lastIndexOf('path-overlay unselected') < all.indexOf('class="path-overlay"'));
  assert.equal(all.match(/class="ink" d="[^"]+"/)?.[0], single.match(/class="ink" d="[^"]+"/)?.[0]);
});

test('the path overlay stays visible while drawing but adds no handles that would intercept another tool', () => {
  for (const tool of ['pen', 'ellipse', 'rectangle', 'fill', 'erase'] as const) {
    const overlay = canvas({ tool, showPaths: true });
    assert.equal(overlay.match(/path-overlay unselected/g)?.length, 3);
    assert.equal(overlay.match(/class="anchor/g)?.length, 11);
    assert.doesNotMatch(overlay, /data-point|data-segment/);
    assert.equal(overlay.match(/data-path=/g)?.length ?? 0, ['fill', 'erase'].includes(tool) ? 3 : 0);
  }
});

test('overlapping hit areas pick the nearest visible point, including other paths and controls', () => {
  const points = [5, 5.25, 5.5].map(x => ({ x, y: 6 }));
  const g = make({ ...line, points }, { ...line, points: [points[0], { x: 5.02, y: 6, control: true }, { x: 6, y: 7 }] });
  for (const [i, p] of points.entries()) assert.deepEqual(nearestPoint(g, p, .4, true), { path: 0, point: i });
  assert.deepEqual(nearestPoint(g, points[0], .4, true, { path: 1 }), { path: 1, point: 0 });
  assert.deepEqual(nearestPoint(g, { x: 5.02, y: 6 }, .4, true, { path: 0 }), { path: 1, point: 1 });
  assert.deepEqual(nearestPoint(g, { x: 5.02, y: 6 }, .4, false, { path: 0 }), { path: 0, point: 0 });
  assert.equal(nearestPoint(g, points[0], .4, false), undefined);
  assert.equal(nearestPoint(g, { x: 24, y: 6 }, .4, true), undefined);
});

test('rectangle and eight-arc ellipse support reversed drags and Shift proportions', () => {
  const start = { x: 26, y: 2 }, end = { x: 6, y: 12 };
  assert.deepEqual(shapePoints('rectangle', start, end, true), [start, { x: 16, y: 2 }, { x: 16, y: 12 }, { x: 26, y: 12 }]);
  assert.deepEqual(shapePoints('ellipse', start, { ...end, y: 2 }, false), []);
  const oval = pathSchema.parse({ points: shapePoints('ellipse', start, end, false), closed: true, kind: 'fill' });
  const segments = segmentEnds(oval);
  assert.equal(segments.length, 8);
  assert.ok(segments.every(s => s.control));
  assert.deepEqual(segments.at(-1)?.end, segments[0].start);
  assert.ok(Math.abs(area(outlines(make(oval), defaults)[0]) - Math.PI * 50) < 1);
  assert.deepEqual(horizontalBounds(make(oval), defaults), { left: 6, right: 26 });
});

test('curve editing and point removal preserve valid controls, including the closing segment', () => {
  const curved = toggleCurve(line, 0);
  assert.equal(pathD(curved), 'M4 6Q13 1.5 22 6');
  assert.deepEqual(toggleCurve(curved, 0), line);
  assert.deepEqual(removePoint(curved, 1), line);
  assert.equal(removePoint(curved, 0), undefined);
  const box = rect(6, 24);
  const arc = toggleCurve(box, 3);
  assert.ok(arc.points.at(-1)?.control);
  assert.equal(segmentEnds(arc).at(-1)?.end, arc.points[0]);
  assert.deepEqual(toggleCurve(arc, 3), box);
  assert.deepEqual(removePoint(arc, 0)?.points, box.points.slice(1));
});

test('contours combine overlaps and subtract holes with opposite winding', () => {
  const outer = rect(2, 20), inner = rect(6, 12, 'cutout');
  const ring = outlines(make(inner, outer), defaults);
  assert.equal(ring.length, 2);
  assert.deepEqual(ring.map(area).sort((a, b) => a - b), [-36, 324]);
  const overlap = outlines(make(outer, rect(12, 30)), defaults);
  assert.equal(overlap.length, 1);
  assert.equal(area(overlap[0]), 324 * 2 - 64);
  assert.deepEqual(outlines(make(inner), defaults), []);
});

test('the editor retains quadratic outer edges and counter edges, including reversed closing arcs', () => {
  const ellipse = (from: number, to: number, kind: Stroke['kind']): Stroke => ({
    points: shapePoints('ellipse', { x: from, y: from }, { x: to, y: to }, false), kind, closed: true,
  });
  const g = make(ellipse(2, 30, 'fill'), ellipse(8, 24, 'cutout'));
  const ink = inkContours(g, defaults);
  assert.equal(ink.length, 2);
  assert.deepEqual(ink.map(path => path.filter(p => p.control).length), [8, 8]);
  assert.ok(ink.every(path => !path[0].control && path.at(-1)!.control));
  assert.ok(area(ink[0]) * area(ink[1]) < 0);
  assert.equal(outlineD(g, defaults).match(/Q/g)?.length, 16);
});

test('resolved borders take precedence when a cut, overlap or stroke changes a curved contour', () => {
  const rounded = toggleCurve(rect(5, 20), 0);
  for (const g of [make(rounded, rect(10, 24)), make(rounded, rect(10, 24, 'cutout')),
    make({ ...rounded, kind: 'stroke' })]) {
    assert.deepEqual(inkContours(g, defaults), outlines(g, defaults));
    assert.doesNotMatch(outlineD(g, defaults), /Q/);
  }
  const separate = make(rounded, rect(10, 24), toggleCurve(rect(26, 30), 3));
  assert.equal(inkContours(separate, defaults).flat().filter(p => p.control).length, 1);
});

test('an inserted anchor leaves lines and quadratic curves in place, including a closing curve', () => {
  const straight = splitSegment(line, 0)!;
  assert.equal(straight.point, 1);
  assert.deepEqual(straight.stroke.points[1], { x: 13, y: 6 });
  for (const [curve, start] of [[toggleCurve(line, 0), 0], [toggleCurve(rect(6, 24), 3), 3]] as const) {
    const result = splitSegment(curve, start)!;
    assert.doesNotThrow(() => pathSchema.parse(result.stroke));
    const before = segmentEnds(curve).at(-1)!;
    const after = segmentEnds(result.stroke).slice(-2);
    const at = ({ start, end, control }: typeof before, t: number) =>
      (['x', 'y'] as const).map(d => (1-t)**2 * start[d] + 2*(1-t)*t*control![d] + t*t*end[d]);
    for (let i = 0; i <= 32; i++) {
      const t = i/32, index = t < .5 ? 0 : 1;
      assert.deepEqual(at(before, t), at(after[index], 2*t-index));
    }
  }
});

test('stroke width, cap overrides, closed strokes and spacing use the exported ink bounds', () => {
  const g = make(line);
  assert.deepEqual(horizontalBounds(g, defaults), { left: 4, right: 22 });
  assert.deepEqual(horizontalBounds(g, { ...defaults, cap: 'square' }), { left: 2.5, right: 23.5 });
  assert.deepEqual(horizontalBounds(make({ ...line, cap: 'square', width: 4 }), defaults), { left: 2, right: 24 });
  assert.equal(outlines(make(rect(4, 24, 'stroke')), defaults).length, 2);
  const fitted = fitSpacing(g, defaults);
  assert.equal(fitted.advance, 21);
  assert.deepEqual(horizontalBounds(fitted, defaults), { left: 1.5, right: 19.5 });
  assert.equal(g.paths[0].points[0].x, 4);
  const blank = make();
  assert.equal(fitSpacing(blank, defaults), blank);
});
