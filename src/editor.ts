import {
  canvasMarkup, movePath, nearestPoint, POINT_RADIUS, removePoint, shapePoints, snapped, splitSegment, toggleCurve,
  type Selection, type Shape, type Tool,
} from './canvas.ts';
import { byId, input, button, select, onClick, pressed, message } from './dom.ts';
import { fitSpacing, glyphSvg, horizontalBounds, segmentEnds } from './font/geometry.ts';
import { defaultGrid, gridLabel, gridSizes, stepLabel, visibleGrid, zoomForGrid, zoomLevels, type GridOptions } from './grid.ts';
import { GRID, glyphSchema, newGlyph, unicode, validationMessage, type Glyph, type Point, type Project, type Stroke } from './model.ts';
import { getPreference, setPreference } from './persistence.ts';
import { displayCharacter } from './unicode.ts';

type EditorHost = {
  project: () => Project;
  commit: (glyph: Glyph | null) => void;
  notify: (message: string) => void;
  history: () => void;
};

type Drag = { id: number; start: Point; selection: Selection; glyph: Glyph; moved: boolean };
type ShapeDrag = { id: number; start: Point; type: Shape; glyph: Glyph };
type PenPrefs = Pick<Stroke, 'width' | 'cap'>;
const hints = {
  select: 'パスを選択し、線や頂点をドラッグ',
  pen: '点を順に置き、始点で閉じるか Enter で確定',
  rectangle: 'ドラッグで長方形 / Shift で正方形',
  ellipse: 'ドラッグで円 / Shift で正円',
  fill: '閉じた線をクリックして塗りを切り替え',
  erase: '消したいパスをクリック',
};
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

export class Editor {
  host: EditorHost;
  code = 65;
  tool: Tool = 'pen';
  draft: Point[] = [];
  private cursor?: Point;
  private selected?: Selection;
  private drag?: Drag;
  private shape?: ShapeDrag;
  private transient?: Glyph;
  private options = { ...defaultGrid };
  private zoom = 1;
  private prefs: PenPrefs = {};
  private grid = document.getElementById('grid') as unknown as SVGSVGElement;
  private stage = byId('stage');

  constructor(host: EditorHost) {
    this.host = host;
    const size = Number(getPreference('gridSize'));
    if (gridSizes.includes(size)) this.options.gridSize = size;
    this.options.showGrid = getPreference('showGrid') !== 'false';
    this.options.snap = getPreference('snap') !== 'false';
    this.options.showPaths = getPreference('showPaths') === 'true';
    this.grid.addEventListener('pointerdown', e => this.pointerDown(e));
    this.grid.addEventListener('pointermove', e => this.pointerMove(e));
    this.grid.addEventListener('pointerup', e => this.pointerUp(e));
    this.grid.addEventListener('pointercancel', () => this.cancelDrag());
    this.grid.addEventListener('pointerleave', () => {
      if (this.cursor) { this.cursor = undefined; this.paint(); }
    });
    this.grid.addEventListener('contextmenu', e => {
      e.preventDefault();
      if (this.draft.length) this.finish(false);
    });
    new ResizeObserver(() => this.resize()).observe(this.stage);
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) {
      b.onclick = () => this.choose(b.dataset.tool as Tool);
    }
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-kind]')) {
      b.onclick = () => this.kind(b.dataset.kind as Stroke['kind']);
    }
    onClick('cancel-draft', () => this.cancel());
    onClick('finish', () => this.finish(false));
    onClick('remove-path', () => this.deleteSelection());
    onClick('curve', () => this.curve());
    onClick('add-point', () => this.addPoint());
    onClick('duplicate-path', () => this.duplicatePath());
    onClick('fit-spacing', () => {
      if (this.draft.length > 1 && !this.finish(false)) return;
      this.commit(fitSpacing(this.current(), this.settings));
    });
    onClick('assign-blank', () => this.commit(this.current()));
    onClick('show-paths', () => this.configureGrid({ showPaths: !this.options.showPaths }));
    onClick('show-grid', () => this.configureGrid({ showGrid: !this.options.showGrid }));
    onClick('snap', () => this.configureGrid({ snap: !this.options.snap }));
    select('grid-size').onchange = () => this.configureGrid({ gridSize: Number(select('grid-size').value), showGrid: true });
    onClick('zoom-grid', () => this.setZoom(zoomForGrid(this.options.gridSize, this.baseWidth())));
    onClick('zoom-in', () => this.setZoom(zoomLevels.find(z => z > this.zoom) ?? this.zoom));
    onClick('zoom-out', () => this.setZoom(zoomLevels.findLast(z => z < this.zoom) ?? this.zoom));
    onClick('reset-zoom', () => this.setZoom(1));
    for (const axis of ['x', 'y'] as const) {
      const field = input('point-' + axis);
      field.onchange = () => this.setCoordinate(axis, field.valueAsNumber);
      field.onkeydown = e => {
        if (e.key === 'Escape') { this.showCoordinates(true); field.blur(); }
        if (e.key === 'Enter') field.blur();
      };
    }
    input('advance-slider').oninput = () => {
      this.transient = { ...this.current(), advance: input('advance-slider').valueAsNumber };
      input('advance').value = String(this.transient.advance);
      this.preview();
      this.paint();
    };
    for (const id of ['advance', 'advance-slider']) {
      input(id).onchange = () => {
        this.transient = undefined;
        this.commit({ ...this.current(), advance: input(id).valueAsNumber });
      };
    }
    input('width').onchange = () => this.style({ width: input('width').valueAsNumber });
    select('cap').onchange = () => this.style({ cap: select('cap').value as Stroke['cap'] });
  }

  private get selection() {
    return this.selected && this.current().paths[this.selected.path];
  }
  private get settings() { return this.host.project().settings; }
  private get step() { return this.options.snap ? GRID / this.options.gridSize : 0; }
  private get point() {
    const i = this.selected?.point;
    return i === undefined ? undefined : this.selection?.points[i];
  }
  get gridOptions() { return { ...this.options }; }
  configureGrid(update: Partial<GridOptions>) {
    this.options = { ...this.options, ...update };
    for (const [key, value] of Object.entries(update)) setPreference(key, String(value));
    this.cursor = undefined;
    this.render();
  }
  private get saved() { return this.host.project().glyphs.find(g => g.codePoint === this.code); }
  private get penStyle() {
    const strokes = this.saved?.paths.filter(p => p.kind === 'stroke') ?? [];
    const prefs = { ...this.prefs };
    const [first] = strokes;
    if (first?.width && strokes.every(p => p.width === first.width)) prefs.width ??= first.width;
    if (first?.cap && strokes.every(p => p.cap === first.cap)) prefs.cap ??= first.cap;
    return prefs;
  }
  current() { return this.transient ?? this.saved ?? newGlyph(this.code, this.settings); }

  open(code: number) {
    this.code = code;
    this.zoom = 1;
    this.reset();
    this.tool = this.saved?.paths.length ? 'select' : 'pen';
    this.resize();
    this.render();
  }

  reset() {
    this.draft = [];
    this.shape = this.drag = this.transient = this.selected = this.cursor = undefined;
    this.prefs = {};
  }

  private baseWidth() {
    const pad = this.stage.clientWidth > 460 ? 104 : 68;
    return Math.max(240, Math.min(this.stage.clientWidth - pad, this.stage.clientHeight - 68));
  }

  private resize() {
    if (!this.stage.clientWidth) return;
    const size = this.baseWidth() * this.zoom;
    byId('board-shell').style.setProperty('--board-size', Math.floor(size) + 'px');
    this.paint();
  }

  private setZoom(value: number) {
    const el = this.stage;
    const stage = el.getBoundingClientRect();
    const before = this.grid.getBoundingClientRect();
    const cx = stage.left + el.clientWidth / 2, cy = stage.top + el.clientHeight / 2;
    const p = this.point;
    const fx = p ? p.x / GRID : (cx - before.left) / before.width;
    const fy = p ? p.y / GRID : (cy - before.top) / before.height;
    this.zoom = value;
    this.resize();
    const after = this.grid.getBoundingClientRect();
    el.scrollBy(after.left + fx * after.width - stage.left - el.clientWidth / 2,
      after.top + fy * after.height - stage.top - el.clientHeight / 2);
    this.render();
  }

  private paint() {
    if (!this.stage.clientWidth) return;
    this.grid.dataset.tool = this.tool;
    const width = this.grid.getBoundingClientRect().width;
    const { gridSize, showGrid, showPaths } = this.options;
    const grid = showGrid ? visibleGrid(gridSize, width) : 0;
    const enlarge = button('zoom-grid');
    enlarge.hidden = !showGrid || grid === gridSize;
    if (!enlarge.hidden) {
      enlarge.querySelector('span')!.textContent = gridLabel(grid) + ' 表示中';
      enlarge.title = gridLabel(gridSize) + ' のマスを表示するまで拡大';
    }
    this.showCoordinates();
    this.grid.innerHTML = canvasMarkup({
      glyph: this.current(), settings: this.settings, pen: this.penStyle,
      tool: this.tool, draft: this.draft, cursor: this.cursor, selected: this.selected,
      grid, showPaths, width,
    });
  }

  private preview() {
    const svg = glyphSvg(this.current(), this.settings);
    document.querySelectorAll<HTMLElement>('[data-size]').forEach(el => el.innerHTML = svg);
  }

  render() {
    const glyph = this.current();
    const selected = this.selection;
    if (!selected) this.selected = undefined;
    const segment = this.selected?.segment;
    const char = displayCharacter(this.code);
    byId('selected-char').textContent = char;
    byId('selected-char').hidden = !char;
    byId('selected-code').textContent = unicode(this.code);
    byId('unset').hidden = !!this.saved;
    for (const b of document.querySelectorAll<HTMLElement>('[data-tool]')) pressed(b, b.dataset.tool === this.tool);
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-kind]')) {
      pressed(b, b.dataset.kind === selected?.kind);
      b.disabled = !!selected && !selected.closed && b.dataset.kind !== 'stroke';
    }
    const { gridSize, showGrid, showPaths, snap } = this.options;
    pressed(button('show-paths'), showPaths);
    pressed(button('show-grid'), showGrid);
    pressed(button('snap'), snap);
    button('snap').querySelector('span')!.textContent = snap ? stepLabel(gridSize) : '自由';
    button('snap').title = snap ? 'スナップを解除して自由に描画' : stepLabel(gridSize) + ' にスナップ';
    select('grid-size').value = String(gridSize);
    button('zoom-in').disabled = this.zoom === zoomLevels.at(-1);
    button('zoom-out').disabled = this.zoom === zoomLevels[0];
    button('reset-zoom').textContent = this.zoom * 100 + '%';
    byId('hint').textContent = this.draft.length ? '始点で閉じる / Esc で取り消す' :
      this.selected ? '頂点をドラッグして調整' : hints[this.tool];
    byId('draft-actions').hidden = !this.draft.length;
    button('finish').disabled = this.draft.length < 2;
    byId('selection-actions').hidden = !selected;
    button('curve').hidden = button('add-point').hidden = segment === undefined;
    if (selected && segment !== undefined) {
      byId('curve-label').textContent = selected.points[segment+1]?.control ? '直線に戻す' : '曲線にする';
    }
    button('clear-glyph').disabled = button('duplicate').disabled = !this.saved;
    button('assign-blank').hidden = !!this.saved || !!this.draft.length;
    button('fit-spacing').disabled = !horizontalBounds(glyph, this.settings);
    input('advance').value = input('advance-slider').value = String(glyph.advance);
    input('advance-slider').style.setProperty('--progress', (glyph.advance / 48 * 100) + '%');
    input('width').disabled = select('cap').disabled = !!selected && selected.kind !== 'stroke';
    const prefs = selected ?? this.penStyle;
    const strokes = glyph.paths.filter(p => p.kind === 'stroke');
    const widths = new Set(strokes.map(p => p.width ?? this.settings.strokeWidth));
    const caps = new Set(strokes.map(p => p.cap ?? this.settings.cap));
    const width = prefs.width ?? (!selected && widths.size === 1 ? [...widths][0] : this.settings.strokeWidth);
    const cap = prefs.cap ?? (!selected && caps.size === 1 ? [...caps][0] : this.settings.cap);
    input('width').value = !selected && widths.size > 1 ? '' : String(width);
    input('width').placeholder = '混在';
    select('cap').value = !selected && caps.size > 1 ? '' : cap;
    byId('path-field').hidden = !selected;
    byId('width-scope').textContent = selected ? '選択中のパスに適用' :
      strokes.length ? 'この文字のすべての線に適用' : '新しい線に適用';
    this.paint();
    this.preview();
    this.host.history();
  }

  private commit(glyph: Glyph | null) {
    if (glyph && JSON.stringify(glyph) === JSON.stringify(this.saved)) {
      this.render();
      return true;
    }
    if (glyph) {
      const result = glyphSchema.safeParse(glyph);
      if (!result.success) {
        this.host.notify(validationMessage(result.error));
        this.render();
        return false;
      }
    }
    try {
      this.host.commit(glyph);
      return true;
    } catch (error) {
      this.host.notify(message(error));
      this.render();
      return false;
    }
  }

  private updatePath(index: number, stroke?: Stroke) {
    const glyph = this.current();
    const paths = [...glyph.paths];
    if (stroke) paths[index] = stroke;
    else { paths.splice(index, 1); this.selected = undefined; }
    this.commit(paths.length ? { ...glyph, paths } : null);
  }

  private showCoordinates(reset = false) {
    const p = this.point;
    byId('coordinates').hidden = !p;
    if (!p) return;
    for (const axis of ['x', 'y'] as const) {
      const field = input('point-' + axis);
      if (reset || document.activeElement !== field) field.value = String(p[axis]);
    }
  }

  private setCoordinate(axis: 'x' | 'y', value: number) {
    const stroke = this.selection;
    if (!stroke || this.selected?.point === undefined) return;
    if (!(value >= 0 && value <= GRID)) {
      this.host.notify('点の位置は0から32の間で指定してください。');
      this.showCoordinates(true);
      return;
    }
    const { path, point } = this.selected;
    const points = [...stroke.points];
    points[point] = { ...points[point], [axis]: value };
    this.updatePath(path, { ...stroke, points });
    this.showCoordinates(true);
  }

  private style(prefs: PenPrefs) {
    if (prefs.width !== undefined && !(prefs.width >= .25 && prefs.width <= 12)) {
      this.host.notify('線幅は0.25から12マスの間で指定してください。');
      this.render();
      return;
    }
    if (this.selected && this.selection) return this.updatePath(this.selected.path, { ...this.selection, ...prefs });
    this.prefs = { ...this.prefs, ...prefs };
    const glyph = this.current();
    if (glyph.paths.some(p => p.kind === 'stroke')) {
      this.commit({ ...glyph, paths: glyph.paths.map(p => p.kind === 'stroke' ? { ...p, ...prefs } : p) });
    } else this.render();
  }

  private kind(kind: Stroke['kind']) {
    if (this.selected && this.selection) this.updatePath(this.selected.path, { ...this.selection, kind });
  }

  private curve() {
    const segment = this.selected?.segment;
    if (!this.selection || !this.selected || segment === undefined) return;
    this.updatePath(this.selected.path, toggleCurve(this.selection, segment));
  }

  private addPoint() {
    if (!this.selection || !this.selected || this.selected.segment === undefined) return;
    const { path, segment } = this.selected;
    const split = splitSegment(this.selection, segment);
    if (!split) return;
    const glyph = this.current(), paths = [...glyph.paths];
    paths[path] = split.stroke;
    if (this.commit({ ...glyph, paths })) {
      this.selected = { path, point: split.point };
      this.render();
    }
  }

  private duplicatePath() {
    const path = this.selection;
    if (!path) return;
    const direction = (axis: 'x' | 'y') => path.points.some(p => p[axis] > GRID - 1) ? -1 : 1;
    const copy = movePath(path, direction('x'), direction('y'));
    const glyph = this.current();
    if (this.commit({ ...glyph, paths: [...glyph.paths, copy] })) {
      this.selected = { path: glyph.paths.length };
      this.render();
    }
  }

  private deleteSelection() {
    if (!this.selected || !this.selection) return;
    const { path, point } = this.selected;
    const edited = point === undefined ? undefined : removePoint(this.selection, point);
    this.selected = edited ? { path } : undefined;
    this.updatePath(path, edited);
  }

  choose(tool: Tool) {
    if (this.drag || this.shape) this.cancelDrag();
    if (this.draft.length > 1 && !this.finish(false)) return;
    this.tool = tool;
    this.selected = this.cursor = undefined;
    this.draft = [];
    this.render();
  }

  cancel() {
    this.shape = this.drag = this.transient = this.selected = this.cursor = undefined;
    this.draft = [];
    this.render();
  }

  undoPoint() {
    if (this.draft.length) { this.draft.pop(); this.render(); return true; }
    return false;
  }

  finish(closed: boolean) {
    if (this.draft.length < (closed ? 3 : 2)) return false;
    const glyph = this.current();
    const points = this.draft;
    const stroke: Stroke = { kind: 'stroke', closed, points, ...this.penStyle };
    this.draft = [];
    this.cursor = undefined;
    if (this.commit({ ...glyph, paths: [...glyph.paths, stroke] })) return true;
    this.draft = points;
    this.render();
    return false;
  }

  private position(e: PointerEvent) {
    const rect = this.grid.getBoundingClientRect();
    return { x: (e.clientX - rect.x) / rect.width * GRID, y: (e.clientY - rect.y) / rect.height * GRID };
  }

  private drawPosition(e: PointerEvent) {
    const p = this.position(e);
    // An adjacent grid intersection must not complete the pen stroke.
    const radius = (e.pointerType === 'touch' ? 13 : 7) * GRID / this.grid.getBoundingClientRect().width;
    const threshold = this.step ? Math.min(radius, this.step / 2) : radius;
    const first = this.draft[0], last = this.draft.at(-1);
    if (this.draft.length >= 3 && Math.hypot(first.x - p.x, first.y - p.y) <= threshold) return first;
    if (last && Math.hypot(last.x - p.x, last.y - p.y) <= threshold) return last;
    return snapped(p, this.step);
  }

  private pointerDown(e: PointerEvent) {
    if (e.button !== 0 || !e.isPrimary || this.drag || this.shape) return;
    e.preventDefault();
    this.grid.focus({ preventScroll: true });
    if (this.tool === 'rectangle' || this.tool === 'ellipse') {
      this.shape = { id: e.pointerId, start: snapped(this.position(e), this.step), type: this.tool, glyph: this.current() };
      this.grid.setPointerCapture(e.pointerId);
      return;
    }
    if (this.tool === 'pen') {
      const p = this.drawPosition(e);
      if (this.draft.length >= 3 && same(this.draft[0], p)) this.finish(true);
      else if (this.draft.length && same(this.draft.at(-1)!, p)) this.finish(false);
      else { this.draft.push(p); this.cursor = undefined; this.render(); }
      return;
    }
    const target = (e.target as SVGElement).dataset;
    const glyph = this.current();
    const position = this.position(e);
    const radius = POINT_RADIUS * GRID / this.grid.getBoundingClientRect().width;
    const hit = this.tool === 'select' ? nearestPoint(glyph, position, radius, this.options.showPaths, this.selected) : undefined;
    const point = hit?.point;
    const path = hit?.path ?? Number(target.path);
    const stroke = glyph.paths[path];
    if (!stroke) { this.cancel(); return; }
    if (this.tool === 'erase') return this.updatePath(path);
    if (this.tool === 'fill') {
      if (!stroke.closed) { this.host.notify('塗りには閉じたパスが必要です。'); return; }
      this.updatePath(path, { ...stroke, kind: stroke.kind === 'stroke' ? 'fill' : 'stroke' });
      return;
    }
    let segment = point !== undefined || target.segment === undefined ? undefined : Number(target.segment);
    if (point === undefined && segment === undefined) {
      // Select the closest segment even on the first click, before the handles appear.
      let nearest = Infinity;
      for (const { start, end, control, i } of segmentEnds(stroke)) {
        const ax = control?.x ?? (start.x + end.x)/2, ay = control?.y ?? (start.y + end.y)/2;
        for (let j = 0; j <= 20; j++) {
          const t = j/20, s = 1-t;
          const distance = Math.hypot(
            position.x - s*s*start.x - 2*t*s*ax - t*t*end.x,
            position.y - s*s*start.y - 2*t*s*ay - t*t*end.y,
          );
          if (distance < nearest) { nearest = distance; segment = i; }
        }
      }
    }
    this.selected = { path, point, segment };
    this.drag = { id: e.pointerId, selection: this.selected, start: position, glyph, moved: false };
    this.grid.setPointerCapture(e.pointerId);
    this.render();
  }

  private pointerMove(e: PointerEvent) {
    if (!e.isPrimary) return;
    if (this.shape?.id === e.pointerId) {
      const { type, start, glyph } = this.shape;
      const points = shapePoints(type, start, snapped(this.position(e), this.step), e.shiftKey);
      const stroke: Stroke = { points, kind: 'stroke', closed: true, ...this.penStyle };
      this.transient = points.length ? { ...glyph, paths: [...glyph.paths, stroke] } : undefined;
      this.paint();
      this.preview();
      return;
    }
    if (this.tool === 'pen') {
      const next = this.drawPosition(e);
      if (!this.cursor || !same(this.cursor, next)) { this.cursor = next; this.paint(); }
      return;
    }
    const drag = this.drag;
    if (!drag || e.pointerId !== drag.id) return;
    const { path, point } = drag.selection;
    const paths = [...drag.glyph.paths];
    const p = this.position(e);
    let dx = p.x - drag.start.x, dy = p.y - drag.start.y;
    const pixel = GRID / this.grid.getBoundingClientRect().width;
    const threshold = this.step ? Math.max(2 * pixel, Math.min(3 * pixel, this.step / 2)) : 3 * pixel;
    if (!drag.moved && Math.hypot(dx,dy) < threshold) return;
    drag.moved = true;
    if (point !== undefined) {
      const origin = paths[path].points[point];
      const target = snapped({ x: origin.x + dx, y: origin.y + dy }, this.step);
      dx = target.x - origin.x;
      dy = target.y - origin.y;
    } else if (this.step) {
      dx = Math.round(dx/this.step)*this.step;
      dy = Math.round(dy/this.step)*this.step;
    }
    paths[path] = movePath(paths[path], dx, dy, point);
    this.transient = { ...drag.glyph, paths };
    this.paint();
    this.preview();
  }

  private pointerUp(e: PointerEvent) {
    if (this.shape?.id === e.pointerId) {
      this.pointerMove(e);
      const glyph = this.transient;
      this.shape = this.transient = undefined;
      if (glyph) {
        this.selected = { path: glyph.paths.length - 1 };
        this.tool = 'select';
        this.commit(glyph);
      }
      return;
    }
    if (!this.drag || e.pointerId !== this.drag.id) return;
    const changed = this.transient;
    this.drag = this.transient = undefined;
    if (changed) this.commit(changed);
  }

  private cancelDrag() {
    this.shape = this.drag = this.transient = undefined;
    this.render();
  }

  key(e: KeyboardEvent) {
    const k = e.key.toLowerCase();
    if (this.selection && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && k === 'd') {
      this.duplicatePath();
      return true;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const tools = { v: 'select', p: 'pen', b: 'fill', e: 'erase', r: 'rectangle', o: 'ellipse' } as const;
    if (k === 'a') button('show-paths').click();
    else if (k === 'g') button('show-grid').click();
    else if (k in tools) this.choose(tools[k as keyof typeof tools]);
    else if (k === 'escape' && (this.draft.length || this.selected || this.drag || this.shape)) this.cancel();
    else if (k === 'enter' && this.draft.length) this.finish(false);
    else if (k === 'delete' || k === 'backspace') {
      if (!this.undoPoint()) this.deleteSelection();
    } else if (k.startsWith('arrow') && this.selected && this.selection) {
      const s = e.shiftKey ? 1 : this.step || .1;
      const x = k === 'arrowright' ? s : k === 'arrowleft' ? -s : 0;
      const y = k === 'arrowdown' ? s : k === 'arrowup' ? -s : 0;
      this.updatePath(this.selected.path, movePath(this.selection, x, y, this.selected.point));
    } else return false;
    return true;
  }
}
