import { byId, input, onClick, select, message } from './dom.ts';
import { capOptions, dropArrow } from './view.ts';
import { type Project, type Settings, nameSchema, parseCode, unicode } from './model.ts';

type DialogOptions = {
  title: string;
  body: string;
  submit: string;
  run?: () => void | Promise<void>;
  init?: () => void;
};

export function dialog(options: DialogOptions) {
  const modal = byId<HTMLDialogElement>('dialog');
  const form = byId<HTMLFormElement>('dialog-form');
  byId('dialog-title').textContent = options.title;
  byId('dialog-content').innerHTML = options.body;
  byId('submit').textContent = options.submit;
  byId('cancel').hidden = !options.run;
  byId('dialog-error').hidden = true;
  options.init?.();
  form.onsubmit = async e => {
    e.preventDefault();
    try {
      await options.run?.();
      modal.close();
    } catch (error) {
      byId('dialog-error').textContent = message(error);
      byId('dialog-error').hidden = false;
    }
  };
  modal.showModal();
  modal.querySelector<HTMLInputElement>('input')?.select();
}
export function setupDialogs() {
  const close = () => byId<HTMLDialogElement>('dialog').close();
  onClick('close-dialog', close);
  onClick('cancel', close);
}

const nameField = '<label class="name-field">フォント名<input type="text" id="family" required maxlength="64" autocomplete="off"></label>';
function readName() {
  const name = nameSchema.safeParse(input('family').value);
  if (!name.success) throw new Error('フォント名を入力してください。');
  return name.data;
}

export function projectSettings(project: Project, apply: (data: Settings & { name: string }) => void) {
  const fields = [
    ['defaultAdvance', '新しい文字の送り幅', 0, 48],
    ['strokeWidth', '標準の線幅', .25, 12],
    ['capLine', '大文字の上端', 0, 22],
    ['xLine', '小文字の上端', 1, 28],
    ['baseline', 'ベースライン', 12, 32],
  ] as const;
  const row = ([id, text, min, max]: typeof fields[number]) =>
    `<div class="field"><label for="${id}">${text}</label><label class="unit"><input type="number" id="${id}" min="${min}" max="${max}" required step="any" value="${project.settings[id]}">マス</label></div>`;
  dialog({
    title: 'フォント設定', submit: '適用',
    body: `${nameField}
      <div class="settings-fields">${fields.slice(0, 2).map(row).join('')}
        <div class="field"><label for="default-cap">標準の線端</label><label class="drop-select"><select id="default-cap">${capOptions}</select>${dropArrow}</label></div>
      </div>
      <div class="settings-fields">
        <p>ガイドの位置はグリッドの上端から指定します。</p>
        ${fields.slice(2).map(row).join('')}
      </div>`,
    init() { input('family').value = project.name; select('default-cap').value = project.settings.cap; },
    run() {
      const settings = { ...project.settings, name: readName(), cap: select('default-cap').value as Settings['cap'] };
      for (const [key] of fields) settings[key] = input(key).valueAsNumber;
      apply(settings);
    },
  });
}

const replaceWarning = '<p>編集中のプロジェクトを置き換えます。必要な場合は先にJSONを保存してください。</p>';
export function createProject(run: (name: string) => void) {
  dialog({
    title: '新規プロジェクト', body: replaceWarning + nameField, submit: '置き換えて作成',
    init() { input('family').value = 'Untitled'; }, run: () => run(readName()),
  });
}

export function replaceProject(title: string, run: () => void | Promise<void>) {
  dialog({ title, body: replaceWarning, submit: '読み込む', run });
}

export function duplicateGlyph(code: number, project: Project, run: (dest: number) => void) {
  dialog({
    title: '別の文字に複製', submit: '複製',
    body: `<p>${unicode(code)} のパスと送り幅を複製します。</p>
      <label class="name-field">複製先<input id="destination" maxlength="10" required type="text" placeholder="例　あ / U+3042" autocomplete="off"></label>
      <p id="destination-state"></p>`,
    init() {
      input('destination').oninput = () => {
        const dest = parseCode(input('destination').value);
        byId('destination-state').textContent = dest === undefined ? '' :
          unicode(dest) + (project.glyphs.some(g => g.codePoint === dest) ? ' は上書きされます。' : '');
      };
    },
    run() {
      const dest = parseCode(input('destination').value);
      if (dest === undefined) throw new Error('1文字またはUnicodeを指定してください。');
      if (dest === code) throw new Error('別の文字を指定してください。');
      run(dest);
    },
  });
}

export function shortcuts() {
  const rows = [
    ['文字を検索', '/'], ['元に戻す', 'Cmd / Ctrl + Z'], ['やり直す', 'Cmd / Ctrl + Shift + Z'],
    ['プロジェクトを保存', 'Cmd / Ctrl + S'], ['選択・ペン・塗り・消しゴム', 'V / P / B / E'],
    ['長方形・円', 'R / O'], ['正方形・正円', 'Shift + ドラッグ'],
    ['全パスを表示・グリッドを表示', 'A / G'],
    ['選択したパスを複製', 'Cmd / Ctrl + D'],
    ['線を確定', 'Enter'], ['選択した点やパスを移動', '← ↑ ↓ →'], ['選択を削除', 'Delete'],
    ['前の文字・次の文字', 'Alt + ← / →'], ['描画や選択を解除・一覧に戻る', 'Esc'],
  ];
  dialog({
    title: 'キーボードショートカット', submit: '閉じる',
    body: '<div class="shortcuts">' + rows.map(([label, keys]) =>
      `<div><span>${label}</span><kbd>${keys}</kbd></div>`).join('') + '</div>',
  });
}
