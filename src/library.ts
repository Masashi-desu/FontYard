import { byId, input, onClick, button, select, pressed } from './dom.ts';
import { icon } from './icons.ts';
import { type Project, unicode } from './model.ts';
import { adjacent, browse, defaultFilter, displayCharacter, referenceCharacter, type Filter, type Status, type Category } from './unicode.ts';
import { glyphSvg } from './font/geometry.ts';
import { Specimen } from './specimen.ts';

export class Library {
  filter = { ...defaultFilter };
  private view?: ReturnType<typeof browse>;
  private renderedPage = 0;
  private get codes() { return this.view?.codes ?? []; }
  project: () => Project;
  specimen: Specimen;
  panel = byId('library');
  cards = byId('cards');
  private scroll = 0;
  private lastProject?: Project;

  constructor(project: () => Project, open: (code: number) => void) {
    this.project = project;
    this.specimen = new Specimen(project);
    this.cards.addEventListener('click', e => {
      const target = (e.target as Element).closest<HTMLButtonElement>('[data-code]');
      if (target) open(Number(target.dataset.code));
    });
    this.cards.addEventListener('keydown', e => {
      if (!(e.target instanceof HTMLButtonElement)) return;
      const columns = getComputedStyle(this.cards).gridTemplateColumns.split(' ').length;
      const moves: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -columns, ArrowDown: columns };
      if (e.key in moves) {
        e.preventDefault();
        const index = this.codes.indexOf(Number(e.target.dataset.code));
        (this.cards.children[index + moves[e.key]] as HTMLButtonElement | undefined)?.focus();
      }
    });
    input('search').oninput = () => this.change({ query: input('search').value, status: 'all' });
    input('search').onkeydown = e => {
      if (e.isComposing) return;
      if (e.key === 'Enter' && this.codes.length) open(this.codes[0]);
      if (e.key === 'Escape') { input('search').blur(); this.change({ query: '' }); }
    };
    select('category').onchange = () => this.change({ category: select('category').value as Category, query: '' });
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-status]')) {
      b.onclick = () => this.change({ status: b.dataset.status as Status });
    }
    onClick('reset-filter', () => this.change(defaultFilter));
    onClick('prev-page', () => this.change({ page: this.filter.page - 1 }));
    onClick('next-page', () => this.change({ page: this.filter.page + 1 }));
    input('page-number').onchange = () => this.change({ page: Math.max(0, Math.floor(input('page-number').valueAsNumber || 1) - 1) });
  }

  change(filter: Partial<Filter>) {
    this.filter = { ...this.filter, page: 0, ...filter };
    this.render();
    const top = byId('list-tools').offsetTop;
    this.panel.scrollTop = Math.min(this.panel.scrollTop, top);
  }

  hide() {
    if (this.panel.hidden) return;
    this.scroll = this.panel.scrollTop;
    this.panel.hidden = true;
  }

  neighbor(code: number, step: 1 | -1, follow = false) {
    const snapshot = this.lastProject ?? this.project();
    const next = adjacent(snapshot.glyphs, this.filter, this.view, code, step);
    if (follow && next?.view) {
      this.view = next.view;
      this.filter.page = next.view.page;
    }
    return next?.code ?? null;
  }

  show(focus?: number) {
    const wasHidden = this.panel.hidden;
    this.panel.hidden = false;
    const changed = this.project() !== this.lastProject;
    if (changed || this.renderedPage !== this.filter.page) {
      this.render();
      if (changed) void this.specimen.refresh();
    }
    if (wasHidden) this.panel.scrollTop = this.scroll;
    if (focus === undefined) return;
    const target = this.cards.querySelector<HTMLButtonElement>(`[data-code="${focus}"]`);
    if (!target) return;
    target.focus({ preventScroll: true });
    const rect = target.getBoundingClientRect();
    const top = byId('list-tools').getBoundingClientRect().bottom;
    if (rect.top < top) this.panel.scrollTop -= top - rect.top;
    else if (rect.bottom > this.panel.getBoundingClientRect().bottom) target.scrollIntoView({ block: 'nearest' });
  }

  render() {
    const project = this.project();
    const { query, category, status } = this.filter;
    this.view = browse(project.glyphs, this.filter);
    const { codes, count, assigned, total, pages, page } = this.view;
    this.filter.page = page;
    this.renderedPage = page;
    this.lastProject = project;
    const map = new Map(project.glyphs.map(g => [g.codePoint, g]));
    select('category').value = query ? '' : category;
    if (input('search').value !== query) input('search').value = query;
    for (const el of document.querySelectorAll<HTMLElement>('[data-status]')) pressed(el, el.dataset.status === status);
    byId('count').textContent = status === 'all' ? assigned + ' / ' + total : count + ' 文字';
    byId('count').title = '設定済み ' + assigned + ' 文字 / 全 ' + total + ' 文字';
    byId('no-results').hidden = !!codes.length;
    byId('paging').hidden = pages <= 1;
    if (pages > 1) {
      button('prev-page').disabled = page === 0;
      button('next-page').disabled = page + 1 >= pages;
      input('page-number').value = String(page + 1);
      input('page-number').max = String(pages);
      byId('pages').textContent = '/ ' + pages;
      byId('page-range').textContent = unicode(codes[0]) + ' – ' + unicode(codes.at(-1)!);
    }
    const fragment = document.createDocumentFragment();
    for (const code of codes) {
      const glyph = map.get(code);
      const card = document.createElement('button');
      const sample = displayCharacter(code);
      const label = unicode(code);
      const statusText = glyph ? '設定済み' : '未設定';
      card.className = 'card' + (glyph ? '' : ' empty');
      card.dataset.code = String(code);
      card.title = [sample, label, statusText].filter(Boolean).join('  ');
      card.setAttribute('aria-label', card.title);
      const preview = document.createElement('span');
      preview.className = 'letter';
      if (!glyph) {
        preview.innerHTML = icon('plus', 18);
      } else if (glyph.paths.length) {
        preview.innerHTML = glyphSvg(glyph, project.settings);
      } else {
        preview.classList.add('blank');
        preview.textContent = '空白';
      }
      const reference = document.createElement('bdi');
      reference.className = 'reference';
      reference.title = 'システムフォントの見本';
      reference.textContent = referenceCharacter(code);
      const codeLabel = document.createElement('span');
      codeLabel.className = label.length > 6 ? 'code long' : 'code';
      codeLabel.textContent = label;
      card.append(preview, reference, codeLabel);
      if (glyph) card.insertAdjacentHTML('beforeend', icon('pen', 14));
      fragment.append(card);
    }
    this.cards.replaceChildren(fragment);
  }
}
