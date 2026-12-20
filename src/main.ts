import { byId, button, input, isTextTarget, message, onClick } from './dom.ts';
import { createProject, duplicateGlyph, projectSettings, replaceProject, setupDialogs, shortcuts } from './dialog.ts';
import { fontBytes, type FontFormat } from './font/export.ts';
import { Editor } from './editor.ts';
import { Library } from './library.ts';
import {
  configure, newProject, parseCode, replaceGlyphs, serializeProject, unicode, validateProject, withoutGlyph,
  type Glyph, type Project, type Settings,
} from './model.ts';
import {
  download, fileStem, getPreference, openRepository, openSample, readDraft, saveRepository, setPreference, writeDraft,
} from './persistence.ts';
import { defaultFilter } from './unicode.ts';
import { layout } from './view.ts';
import { registerBrowserTools } from './webmcp.ts';

byId('app').innerHTML = layout;
setupDialogs();

let noticeTimer = 0;
function notify(text: string) {
  byId('notice-text').textContent = text;
  byId('notice').hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => byId('notice').hidden = true, 4500);
}
onClick('dismiss', () => byId('notice').hidden = true);

const systemTheme = matchMedia('(prefers-color-scheme: dark)');
function updateTheme() {
  const theme = getPreference('theme') || (systemTheme.matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = theme;
  button('theme').setAttribute('aria-checked', String(theme === 'dark'));
}
onClick('theme', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  setPreference('theme', next);
  document.documentElement.dataset.theme = next;
  button('theme').setAttribute('aria-checked', String(next === 'dark'));
});
systemTheme.onchange = updateTheme;
updateTheme();

let project = newProject();
let clean: Project | undefined;
let revision: string | null = null;
let repository = false, saving = false;
let selected: number | null = null;
const past: Project[] = [], future: Project[] = [];
const editor = new Editor({
  project: () => project, notify, history: refreshHistory,
  commit: glyph => change(glyph ? replaceGlyphs(project, [glyph]) : withoutGlyph(project, editor.code)),
});
const library = new Library(() => project, code => openGlyph(code));

function refreshHistory() {
  button('undo').disabled = !past.length && !editor.draft.length;
  button('redo').disabled = !future.length || !!editor.draft.length;
  const hasDraft = editor.draft.length >= 2;
  const addsGlyph = hasDraft && !project.glyphs.some(g => g.codePoint === editor.code);
  const count = project.glyphs.length + Number(addsGlyph);
  button('save-menu').classList.toggle('dirty', hasDraft || clean !== project);
  button('save-menu').title = !hasDraft && clean === project ? 'プロジェクトを保存' : '編集内容を保存';
  button('export-ttf').disabled = button('export-woff').disabled = !count;
  byId('export-summary').textContent = count ? count + ' 文字を書き出す' : '文字を作成してください';
}

function persist() {
  const ok = writeDraft({ project, dirty: clean !== project, revision });
  if (!ok) notify('ブラウザに保存できません。JSONをダウンロードしてください。');
  return ok;
}

function render() {
  document.title = (selected === null ? project.name : unicode(selected) + ' · ' + project.name) + ' – FontYard';
  byId('project-name').textContent = project.name;
  byId('project-menu').title = project.name;
  button('reload').hidden = button('save-file').hidden = !repository;
  if (selected !== null) {
    button('prev-char').disabled = library.neighbor(selected, -1) === null;
    button('next-char').disabled = library.neighbor(selected, 1) === null;
    editor.render();
  } else library.show();
  refreshHistory();
}

function change(next: Project) {
  past.push(project);
  if (past.length > 100) past.shift();
  future.length = 0;
  project = next;
  persist();
  render();
}

function historyStep(redo = false) {
  if (selected !== null && !redo && editor.undoPoint()) return;
  const next = (redo ? future : past).pop();
  if (!next) return;
  (redo ? past : future).push(project);
  editor.reset();
  project = next;
  persist();
  render();
}

function flushPen() {
  if (selected === null || !editor.draft.length) return;
  if (editor.draft.length === 1) { editor.cancel(); return; }
  if (!editor.finish(false)) throw new Error('描画中の線を確定できません。');
}

function route() {
  const match = location.hash.match(/^#glyph\/(U\+[0-9a-f]{1,6})$/i);
  const code = match ? parseCode(match[1]) : undefined;
  const previous = selected;
  selected = code ?? null;
  byId('detail').hidden = selected === null;
  if (selected === null) {
    editor.reset();
    library.show(previous ?? undefined);
  } else {
    library.hide();
    editor.open(selected);
  }
  render();
}

function openGlyph(code: number) {
  flushPen();
  const url = '#glyph/' + unicode(code);
  if (selected === null) history.pushState({ fromList: true }, '', url);
  else history.replaceState(history.state, '', url);
  route();
}

function goList(useBack = false) {
  flushPen();
  if (selected === null) return;
  if (useBack && history.state?.fromList) { history.back(); return; }
  history.replaceState(null, '', location.pathname + location.search);
  route();
}

function shiftGlyph(direction: -1 | 1) {
  if (selected === null) return;
  flushPen();
  const code = library.neighbor(selected, direction, true);
  if (code !== null) openGlyph(code);
}

function replace(next: Project, saved = false) {
  editor.reset();
  past.length = future.length = 0;
  project = next;
  clean = saved ? project : undefined;
  library.filter = { ...defaultFilter };
  library.specimen.reset();
  history.replaceState(null, '', location.pathname + location.search);
  route();
  library.panel.scrollTop = 0;
  persist();
}

function configureFont(data: Partial<Settings> & { name?: string }) {
  change(configure(project, data));
}

function upsert(glyphs: Glyph[]) {
  flushPen();
  editor.reset();
  change(replaceGlyphs(project, glyphs));
}

function remove(code: number) {
  flushPen();
  if (!project.glyphs.some(g => g.codePoint === code)) return;
  editor.reset();
  change(withoutGlyph(project, code));
  if (selected === code) editor.choose('pen');
}

async function save() {
  flushPen();
  if (saving) throw new Error('保存中です。');
  if (!repository) {
    if (!writeDraft({ project, revision, dirty: false })) throw new Error('ブラウザに保存できません。');
    clean = project;
    refreshHistory();
    return { saved: true, target: 'browser' };
  }
  const snapshot = project;
  saving = button('save-file').disabled = true;
  try {
    revision = await saveRepository(snapshot, revision);
    clean = snapshot;
    persist();
    render();
    notify('リポジトリに保存しました');
    return { saved: true, target: 'repository', revision };
  } finally {
    saving = button('save-file').disabled = false;
  }
}

function saveJson() {
  flushPen();
  download(serializeProject(project), fileStem(project.name) + '.fontyard.json', 'application/json');
  notify('JSONを書き出しました');
}

function exportFont(format: FontFormat, output: 'download' | 'base64' = 'download') {
  flushPen();
  const bytes = fontBytes(project, format);
  const filename = fileStem(project.name) + '.' + format;
  const meta = { filename, mimeType: 'font/' + format, byteLength: bytes.length, glyphCount: project.glyphs.length };
  if (output === 'base64') {
    let data = '';
    for (let i = 0; i < bytes.length; i += 16384) data += String.fromCharCode(...bytes.subarray(i, i + 16384));
    return { ...meta, base64: btoa(data) };
  }
  download(bytes, filename, meta.mimeType);
  notify(filename + ' を書き出しました');
  return meta;
}

const triggers = Array.from(document.querySelectorAll<HTMLButtonElement>('.dropdown > button'));
function closeMenus() {
  for (const trigger of triggers) {
    byId(trigger.getAttribute('aria-controls')!).hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
  }
}

for (const trigger of triggers) {
  const menu = byId(trigger.getAttribute('aria-controls')!);
  trigger.onclick = () => {
    const open = menu.hidden;
    closeMenus();
    if (open) { menu.hidden = false; trigger.setAttribute('aria-expanded', 'true'); }
  };
  menu.addEventListener('click', closeMenus);
}

document.addEventListener('pointerdown', e => { if (!(e.target as Element).closest('.dropdown')) closeMenus(); });
document.addEventListener('focusin', e => { if (!(e.target as Element).closest('.dropdown')) closeMenus(); });
function action(id: string, handler: () => unknown) {
  onClick(id, async () => {
    try { await handler(); } catch (error) { notify(message(error)); }
  });
}
action('settings', () => projectSettings(project, configureFont));
action('detail-settings', () => projectSettings(project, configureFont));
action('shortcuts', shortcuts);
action('new-project', () => createProject(name => replace(newProject(name))));
action('sample', () => replaceProject('見本を開く', async () => replace(await openSample())));
action('import', () => input('file').click());
input('file').onchange = async () => {
  const file = input('file').files?.[0];
  input('file').value = '';
  if (!file) return;
  try {
    if (file.size > 16 * 1024 * 1024) throw new Error('JSONは16 MBまでです。');
    const next = validateProject(JSON.parse(await file.text()));
    replaceProject('JSONから読み込む', () => replace(next));
  } catch (error) {
    notify('読み込めません。' + message(error));
  }
};
action('reload', () => replaceProject('リポジトリから読み込む', async () => {
  const data = await openRepository();
  if (!data) throw new Error('リポジトリに接続できません。');
  revision = data.revision;
  replace(data.project, true);
  notify('リポジトリから読み込みました');
}));
action('undo', () => historyStep());
action('redo', () => historyStep(true));
action('save-file', save);
action('save-json', saveJson);
action('export-ttf', () => exportFont('ttf'));
action('export-woff', () => exportFont('woff'));
action('back', () => goList(true));
action('prev-char', () => shiftGlyph(-1));
action('next-char', () => shiftGlyph(1));
action('duplicate', () => {
  flushPen();
  const source = editor.current();
  duplicateGlyph(source.codePoint, project, dest => {
    upsert([{ ...source, codePoint: dest }]);
    openGlyph(dest);
  });
});
action('clear-glyph', () => {
  remove(editor.code);
  notify('未設定に戻しました。元に戻すことができます。');
});
window.addEventListener('popstate', () => { flushPen(); route(); });

document.addEventListener('keydown', e => {
  if (e.isComposing || byId<HTMLDialogElement>('dialog').open) return;
  const command = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (k === 'escape' && triggers.some(b => b.getAttribute('aria-expanded') === 'true')) {
    closeMenus(); return;
  }
  if (command && k === 's') {
    e.preventDefault();
    if (!repository || e.shiftKey) saveJson();
    else void save().catch(error => notify(message(error)));
    return;
  }
  if (isTextTarget(e.target)) return;
  if (command && (k === 'z' || k === 'y')) { e.preventDefault(); historyStep(k === 'y' || e.shiftKey); return; }
  if (selected === null) {
    if (k === '/' && !command) { e.preventDefault(); input('search').focus(); }
    return;
  }
  if (e.altKey && (k === 'arrowleft' || k === 'arrowright')) {
    e.preventDefault(); shiftGlyph(k === 'arrowleft' ? -1 : 1); return;
  }
  if (editor.key(e)) e.preventDefault();
  else if (k === 'escape') goList(true);
});

async function start() {
  const draft = readDraft();
  const data = await openRepository().catch(() => { notify('ローカルのファイルを開けません。'); return null; });
  repository = !!data;
  if (draft && (draft.dirty || !data || draft.revision === data.revision)) {
    project = draft.project;
    revision = draft.revision;
    if (!draft.dirty) clean = project;
    if (data && data.revision !== revision) notify('リポジトリに更新があります。下書きのJSONを保存できます。');
  } else {
    project = data?.project ?? await openSample().catch(error => {
      notify(message(error));
      return newProject();
    });
    revision = data?.revision ?? null;
    clean = project;
  }
  route();
  await registerBrowserTools({
    project: () => project,
    status: () => ({ selected, revision, repository, dirty: project !== clean || editor.draft.length >= 2, view: editor.gridOptions }),
    showList: filter => { goList(); library.change(filter); },
    open(code, view) {
      openGlyph(code);
      if (view) editor.configureGrid(view);
    },
    upsert, remove, configure: configureFont, create: name => replace(newProject(name)),
    save, export: exportFont,
    async preview(text, size) {
      goList();
      library.panel.scrollTop = 0;
      await library.specimen.set(text, size);
      const assigned = new Set(project.glyphs.map(g => g.codePoint));
      return { text, missing: [...new Set([...text].filter(c => !assigned.has(c.codePointAt(0)!)))] };
    },
  });
}
void start().catch(error => { console.error(error); notify(message(error)); });
