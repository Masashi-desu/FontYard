import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { fontBytes } from '../../src/font/export.ts';
import { defaultGrid } from '../../src/grid.ts';
import { configure, newProject, replaceGlyphs, withoutGlyph } from '../../src/model.ts';
import { browserTools, type ToolHost } from '../../src/webmcp.ts';

function makeHost() {
  let project = newProject();
  let selected: number | null = null;
  let view = { ...defaultGrid };
  let commits = 0;
  const host: ToolHost = {
    project: () => project,
    status: () => ({ repository: false, revision: null, selected, dirty: commits > 0, view }),
    create(name) { project = newProject(name); selected = null; },
    configure(args) { project = configure(project, args); },
    showList() { selected = null; },
    open(code, update) { selected = code; view = { ...view, ...update }; },
    upsert(glyphs) { project = replaceGlyphs(project, glyphs); commits++; },
    remove(code) { project = withoutGlyph(project, code); commits++; },
    async save() { return { saved: true }; },
    async preview(text, size) { return { text, size }; },
    export(format, output) { return { output, bytes: fontBytes(project, format).length }; },
  };
  const tools = browserTools(host);
  function get(name: string) {
    const tool = tools.find(t => t.name === 'fontyard_' + name);
    assert.ok(tool, name);
    return tool;
  }
  async function call(name: string, args: object = {}) {
    return JSON.parse(await get(name).execute(args));
  }
  return { host, get, call, tools, commits: () => commits };
}

const glyph = { codePoint: 0x1f642, advance: 24, paths: [{ points: [{ x: 3, y: 4 }, { x: 10, y: 26 }] }] };

test('editor display options and snap do not rescale or round WebMCP points', async () => {
  const { call, commits } = makeHost();
  const codePoint = 0x540c;
  const points = [{ x: 3.51, y: 29.78 }, { x: 3.51, y: 3.57 }];
  const view = { ...defaultGrid, showPaths: true, gridSize: 128 };
  assert.deepEqual((await call('open_glyph', { codePoint, view })).view, view);
  assert.equal((await call('get_project')).dirty, false);
  assert.equal(commits(), 0);
  await call('upsert_glyph', { glyph: { codePoint, advance: 32, paths: [{ points }] } });
  for (const gridSize of [32, 64, 128, 256, 320, 3200]) {
    const result = await call('open_glyph', { codePoint, view: { gridSize } });
    assert.deepEqual(result.glyph.paths[0].points, points);
    assert.deepEqual(result.view, { ...view, gridSize });
  }
  for (const invalid of [{ gridSize: 42 }, { gridSize: 0 }, { showPaths: 'false' }]) {
    assert.equal((await call('open_glyph', { codePoint: 'B', view: invalid })).isError, true);
    assert.equal((await call('get_project')).selected, codePoint);
  }
  assert.equal(commits(), 1);
});

test('all WebMCP tools provide input schemas and mark the three read-only calls', () => {
  const { tools } = makeHost();
  assert.equal(new Set(tools.map(t => t.name)).size, 13);
  for (const tool of tools) {
    assert.ok(tool.name.startsWith('fontyard_'));
    assert.ok(tool.annotations.untrustedContentHint);
    assert.equal((tool.inputSchema as { type: string }).type, 'object');
  }
  assert.deepEqual(tools.filter(t => t.annotations.readOnlyHint).map(t => t.name),
    ['fontyard_get_project', 'fontyard_list_glyphs', 'fontyard_get_glyph']);
});

test('an agent can start from an empty project, draw, inspect, export and remove a character', async () => {
  const { call, host } = makeHost();
  assert.ok((await call('new_project', { name: 'First' })).isError);
  assert.equal(host.project().name, 'Untitled');
  assert.equal((await call('new_project', { name: 'First', confirmReplace: true })).name, 'First');
  const info = await call('configure_project', { defaultAdvance: 26, cap: 'round' });
  assert.equal(info.settings.defaultAdvance, 26);
  assert.equal((await call('open_glyph', { codePoint: '🙂' })).assigned, false);
  const created = await call('upsert_glyph', { glyph });
  assert.equal(created.unicode, 'U+1F642');
  assert.equal(created.glyph.paths[0].kind, 'stroke');
  assert.match(created.svg, /<path fill="currentColor" d="M/);
  assert.equal((await call('get_glyph')).character, '🙂');
  const summary = await call('get_project', { includeGlyphs: true });
  assert.deepEqual(summary.project, host.project());
  assert.equal(summary.dirty, true);
  const listed = await call('list_glyphs', { query: '🙂Z' });
  assert.equal(listed.assigned, 1);
  assert.equal(listed.entries[1].assigned, false);
  assert.equal(host.status().selected, glyph.codePoint);
  await call('show_list', { category: 'alphabet' });
  assert.equal(host.status().selected, null);
  assert.deepEqual(await call('preview_text', { text: '🙂', size: 88 }), { text: '🙂', size: 88 });
  assert.ok((await call('save_project')).saved);
  assert.ok((await call('export_font', { format: 'woff', output: 'base64' })).bytes > 0);
  assert.equal((await call('delete_glyph', { codePoint: 'U+1F642' })).assigned, false);
  assert.equal((await call('get_project')).glyphCount, 0);
});

test('invalid batches return structured errors before any edit and valid batches are one commit', async () => {
  const { call, commits, host } = makeHost();
  for (const bad of [glyph, { ...glyph, codePoint: 0xd800 }, { ...glyph, advance: 60 }, { ...glyph, unknown: 1 }]) {
    const result = await call('upsert_glyphs', { glyphs: [glyph, bad] });
    assert.equal(result.isError, true);
    assert.ok(result.error);
  }
  assert.equal(commits(), 0);
  const ok = await call('upsert_glyphs', { glyphs: [glyph, { codePoint: 32, advance: 10, paths: [] }] });
  assert.equal(ok.glyphCount, 2);
  assert.equal(commits(), 1);
  assert.ok((await call('configure_project', { baseline: 13, xLine: 18 })).isError);
  assert.equal(host.project().settings.baseline, 26);
});

test('a cancelled WebMCP call cannot mutate the project', async () => {
  const { get, commits } = makeHost();
  await assert.rejects(get('upsert_glyph').execute({ glyph }, { signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(commits(), 0);
});
