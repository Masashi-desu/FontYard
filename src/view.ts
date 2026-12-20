import { icon, type Icon } from './icons.ts';
import { gridLabel, gridSizes } from './grid.ts';
import { categories } from './unicode.ts';

export function iconButton(id: string, label: string, image: Icon, size = 18) {
  return `<button type="button" class="square" id="${id}" aria-label="${label}" title="${label}">${icon(image, size)}</button>`;
}
function menuItem(id: string, image: Icon, text: string, note = '') {
  return `<button id="${id}">${icon(image, 17)}<span>${text}${note ? '<small>' + note + '</small>' : ''}</span></button>`;
}

export const capOptions = '<option value="butt">平型</option><option value="round">丸型</option><option value="square">角型</option>';
export const dropArrow = icon('chevron-down', 13);
const header = `
<header class="app-header">
  <div class="brand"><img src="${import.meta.env.BASE_URL}fontyard.svg" width="34" height="34" alt=""><span>FontYard<span class="period">.</span></span></div>
  <i class="divider"></i>
  <div class="dropdown project">
    <button class="plain" id="project-menu" aria-haspopup="true" aria-expanded="false" aria-controls="project-options">
      ${icon('folder')}<span id="project-name"></span>${dropArrow}
    </button>
    <div class="menu" id="project-options" hidden>
      ${menuItem('settings', 'settings', 'フォント設定')}
      ${menuItem('new-project', 'plus', '新規プロジェクト')}
      <hr>
      ${menuItem('import', 'upload', 'JSONから読み込む')}
      ${menuItem('reload', 'refresh', 'リポジトリから読み込む')}
      ${menuItem('sample', 'text', '見本を開く')}
    </div>
  </div>
  <span class="spacer"></span>
  <div class="header-tools">
    <div class="group history">
      ${iconButton('undo', '元に戻す', 'undo')}
      ${iconButton('redo', 'やり直す', 'redo')}
    </div>
    <i class="divider"></i>
    ${iconButton('shortcuts', 'キーボードショートカット', 'shortcuts', 20)}
    <button class="theme" id="theme" role="switch" aria-checked="false" aria-label="ダークテーマ" title="テーマを切り替える">
      ${icon('sun', 16)}${icon('moon', 16)}
    </button>
  </div>
  <div class="dropdown save">
    <button class="button" id="save-menu" aria-label="プロジェクトを保存" aria-expanded="false" aria-controls="save-options">
      ${icon('save', 17)}<span>保存</span>${dropArrow}
    </button>
    <div class="menu right" id="save-options" hidden>
      ${menuItem('save-file', 'save', 'リポジトリに保存')}
      ${menuItem('save-json', 'download', 'JSONをダウンロード')}
    </div>
  </div>
  <div class="dropdown export">
    <button class="button primary" id="export-menu" aria-label="フォントを書き出す" aria-expanded="false" aria-controls="export-options">
      ${icon('download', 18)}<span>書き出す</span>
    </button>
    <div class="menu right" id="export-options" hidden>
      ${menuItem('export-ttf', 'text', 'TrueType (.ttf)', 'インストール用')}
      ${menuItem('export-woff', 'code', 'WOFF (.woff)', 'Webフォント用')}
      <hr><div id="export-summary"></div>
    </div>
  </div>
</header>`;

const library = `
<main id="library" aria-label="グリフ一覧">
  <div class="wrap">
    <section class="specimen" aria-label="試し打ち">
      <div class="preview-bar">
        <div class="preview-title">${icon('text', 21)}<h2>プレビュー</h2></div>
        ${iconButton('shuffle', '例文を切り替える', 'shuffle', 17)}
        <span class="spacer"></span>
        <div class="size-box">
          <input id="preview-size" type="range" aria-label="プレビューサイズ" min="16" max="144" step="1" value="80">
          <output for="preview-size" id="size-label">80 px</output>
        </div>
        <i class="divider"></i>
        <div class="group align" role="group" aria-label="文字揃え">
          ${iconButton('align-left', '左揃え', 'alignLeft', 17)}
          ${iconButton('align-center', '中央揃え', 'alignCenter', 17)}
          ${iconButton('align-right', '右揃え', 'alignRight', 17)}
        </div>
        <i class="divider"></i>
        ${iconButton('guides', 'ガイド線を表示', 'guides', 19)}
      </div>
      <div class="type-area" id="type-area">
        <div id="guidelines" aria-hidden="true"><i class="cap"></i><i class="mean"></i><i class="base"></i></div>
        <input type="text" id="preview" maxlength="500" aria-label="試し打ち" autocomplete="off" spellcheck="false" placeholder="文字を入力">
      </div>
      <span id="missing" hidden></span>
    </section>
    <div class="list-tools" id="list-tools">
      <div class="list-title"><h1>グリフ一覧</h1><span id="count"></span></div>
      <div class="group filter-group" role="group" aria-label="設定状態">
        <button data-status="all" aria-pressed="true">すべて</button>
        <button data-status="set" aria-pressed="false">設定済み</button>
        <button data-status="empty" aria-pressed="false">未設定</button>
      </div>
      <div class="filters">
        <label class="drop-select category">${icon('collection', 15)}
          <select aria-label="文字セット" id="category">
            <option value="" disabled hidden>検索</option>
            ${Object.entries(categories).map(([key, value]) => '<option value="' + key + '">' + value + '</option>').join('')}
          </select>${dropArrow}
        </label>
        <label class="search">${icon('search', 17)}
          <input type="search" id="search" placeholder="文字・Unicode を検索" aria-label="文字・Unicode を検索" autocomplete="off" spellcheck="false" maxlength="128">
          <kbd>/</kbd>
        </label>
      </div>
    </div>
    <div class="paging" id="paging" hidden>
      <span id="page-range"></span>
      <div class="group">${iconButton('prev-page','前のページ','left',16)}
        <input id="page-number" type="number" min="1" aria-label="ページ番号"><span id="pages"></span>
        ${iconButton('next-page','次のページ','right',16)}
      </div>
    </div>
    <div id="cards" aria-label="文字とUnicode"></div>
    <div class="no-results" id="no-results" hidden>${icon('search', 27)}
      <p>該当する文字がありません</p><button class="button" id="reset-filter">絞り込みを解除</button>
    </div>
  </div>
</main>`;

const detail = `
<main id="detail" aria-label="グリフ編集" hidden>
  <nav class="breadcrumb" aria-label="文字の移動">
    <button id="back" class="plain">${icon('back',17)}グリフ一覧</button>
    <span class="crumb-slash">/</span>
    <strong id="selected-char"></strong><span id="selected-code"></span><span id="unset" hidden>未設定</span>
    <span class="spacer"></span>
    <div class="group">
      ${iconButton('prev-char','前の文字','left',16)}
      ${iconButton('next-char','次の文字','right',16)}
    </div>
  </nav>
  <div class="workarea">
    <section class="studio" aria-label="キャンバス">
      <div class="stage" id="stage">
        <div class="board-shell" id="board-shell">
          <svg id="grid" viewBox="0 0 32 32" tabindex="0" role="application" aria-label="描画グリッド" aria-describedby="hint" xmlns="http://www.w3.org/2000/svg"></svg>
        </div>
      </div>
      <div class="drawing-info">
        <span id="hint"></span>
        <button class="plain" id="zoom-grid" hidden><span></span>${icon('plus', 13)}拡大</button>
        <div id="draft-actions" hidden>
          ${iconButton('cancel-draft','描画を取り消す','close',16)}
          <button class="button small" id="finish">線を確定</button>
        </div>
        <div id="selection-actions" hidden>
          <div id="coordinates" hidden>
            <label class="unit">X<input id="point-x" aria-label="選択した点のX" type="number" min="0" max="32" step="any"></label>
            <label class="unit">Y<input id="point-y" aria-label="選択した点のY" type="number" min="0" max="32" step="any"></label>
          </div>
          <button id="curve" class="button small">${icon('curve',16)}<span id="curve-label">曲線にする</span></button>
          <button id="add-point" class="button small">${icon('plus',15)}頂点を追加</button>
          ${iconButton('duplicate-path','パスを複製','copy',16)}
          ${iconButton('remove-path','選択を削除','trash',17)}
        </div>
      </div>
      <div class="tool-bar">
        <div class="group tools" role="group" aria-label="描画ツール">
          ${([['select','選択','cursor','V'],['pen','ペン','pen','P'],['rectangle','長方形','rectangle','R'],['ellipse','円','ellipse','O'],['fill','塗り','bucket','B'],['erase','消しゴム','eraser','E']] as const)
            .map(([key,label,image,shortcut]) => `<button id="tool-${key}" data-tool="${key}" title="${label} (${shortcut})" aria-label="${label}" aria-pressed="false">${icon(image,18)}<span>${label}</span></button>`).join('')}
        </div>
        <span class="spacer"></span>
        <button id="show-paths" class="square option" aria-label="全パスを表示" title="未選択のパスと頂点も表示 (A)">${icon('paths',18)}<span>全パス</span></button>
        <div class="grid-tools" role="group" aria-label="グリッド">
          ${iconButton('show-grid','グリッドを表示 (G)','grid',17)}
          <label class="drop-select grid-size" title="グリッドのマス数">
            <select id="grid-size" aria-label="グリッドのマス数">
              ${gridSizes.map(n => `<option value="${n}">${gridLabel(n)}</option>`).join('')}
            </select>${dropArrow}
          </label>
        </div>
        <button id="snap" class="square option" aria-label="グリッドにスナップ">${icon('magnet',16)}<span></span></button>
        <div class="group zoom" role="group" aria-label="ズーム">
          ${iconButton('zoom-out','縮小','minus',16)}
          <button id="reset-zoom" aria-label="ズームをリセット">100%</button>
          ${iconButton('zoom-in','拡大','plus',16)}
        </div>
      </div>
    </section>
    <aside class="inspector" aria-label="グリフの設定">
      <section class="inspect-preview">
        <h2>プレビュー</h2>
        <div class="sizes">
          ${[24, 48, 80].map(n => `<div><span data-size="${n}" style="--preview:${n}px"></span><span>${n} px</span></div>`).join('')}
        </div>
      </section>
      <section>
        <h2>グリフ</h2>
        <div class="field"><label for="advance">送り幅</label>
          <button class="auto-fit" id="fit-spacing" title="左右の間を自動調整" aria-label="送り幅を自動調整">自動</button>
          <label class="unit"><input id="advance" type="number" min="0" max="48" step="any">マス</label>
        </div>
        <input type="range" id="advance-slider" min="0" max="48" step=".01" aria-label="送り幅を調整">
        <div class="field"><label for="width">線幅</label><label class="unit"><input id="width" min=".25" max="12" step="any" type="number">マス</label></div>
        <div class="field"><label for="cap">線端</label><label class="drop-select"><select id="cap">${capOptions}</select>${dropArrow}</label></div>
        <div class="path-field" id="path-field" hidden>
          <span>パス</span>
          <div class="group" role="group" aria-label="パスの種類">
            <button data-kind="stroke">線</button><button data-kind="fill">塗り</button><button data-kind="cutout">切り抜き</button>
          </div>
        </div>
        <span class="field-help" id="width-scope"></span>
      </section>
      <section class="inspect-actions">
        <button class="button" id="assign-blank">${icon('plus',16)}空白として設定</button>
        <button class="button" id="duplicate">${icon('copy',16)}別の文字に複製</button>
        <button class="button" id="clear-glyph">${icon('trash',16)}未設定に戻す</button>
        <button class="plain" id="detail-settings">${icon('settings',16)}フォント設定</button>
      </section>
    </aside>
  </div>
</main>`;

export const layout = header + library + detail + `
<input type="file" id="file" accept=".json,application/json" hidden>
<div role="status" class="notice" id="notice" hidden><span id="notice-text"></span>${iconButton('dismiss', '通知を閉じる', 'close', 15)}</div>
<dialog id="dialog" aria-labelledby="dialog-title"><form id="dialog-form">
  <div class="dialog-top"><h2 id="dialog-title"></h2>${iconButton('close-dialog','閉じる','close')}</div>
  <div id="dialog-content"></div><p id="dialog-error" role="alert" hidden></p>
  <footer><button type="button" id="cancel" class="button">キャンセル</button><button type="submit" id="submit" class="button primary">適用</button></footer>
</form></dialog>`;
