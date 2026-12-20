import { fontBytes } from './font/export.ts';
import { GRID, type Glyph, type Project } from './model.ts';
import { byId, input, onClick, pressed } from './dom.ts';

const samples = [
  'The quick brown fox.', 'こんにちは、世界！', 'Hamburgefontsiv', '日本語のフォント', 'Aa Bb Cc 123',
  'あいうえお アイウエオ', 'Hello, FontYard!', '0123456789',
];
const directions = ['left', 'center', 'right'] as const;
type Alignment = typeof directions[number];

// Missing characters in the specimen must not silently display a different font.
function placeholder(codePoint: number): Glyph {
  const paths: Glyph['paths'] = /\s/u.test(String.fromCodePoint(codePoint)) ? [] : [{
    kind: 'stroke', closed: true, width: 0.65, cap: 'butt',
    points: [{ x: 3, y: 5 }, { x: 18, y: 5 }, { x: 18, y: 25 }, { x: 3, y: 25 }],
  }];
  return { codePoint, advance: paths.length ? 21 : 8, paths };
}

export class Specimen {
  text = input('preview');
  area = byId('type-area');
  size = input('preview-size');
  alignment: Alignment = 'center';
  guides = true;
  index = 0;
  face?: FontFace;
  generation = 0;
  manual = false;
  private automaticText = true;
  project: () => Project;

  constructor(project: () => Project) {
    this.project = project;
    this.text.addEventListener('input', () => {
      this.automaticText = false;
      void this.refresh();
    });
    this.size.addEventListener('input', () => {
      this.manual = true;
      this.updateSize();
    });
    onClick('shuffle', () => {
      this.automaticText = true;
      this.index++;
      this.manual = false;
      void this.refresh();
    });
    for (const dir of directions) onClick('align-' + dir, () => this.align(dir));
    onClick('guides', () => this.toggle(!this.guides));
    this.toggle(true);
    this.align(this.alignment);
    // The specimen changes its own height. Only respond to the outer panel.
    new ResizeObserver(() => {
      if (!this.manual && this.area.clientWidth) this.updateSize();
    }).observe(byId('library'));
  }

  set(text: string, size?: number) {
    this.automaticText = false;
    this.text.value = text;
    if (size !== undefined) {
      this.size.value = String(size);
      this.manual = true;
    }
    this.updateSize();
    return this.refresh();
  }

  reset() {
    this.automaticText = true;
    this.manual = false;
    this.index = 0;
  }

  private example(map: Map<number, Glyph>) {
    const choices = samples.filter(sample => [...sample].every(c => map.has(c.codePointAt(0)!)));
    if (!choices.length) {
      const letters = [...map.values()].filter(g => g.paths.length).slice(0, 12)
        .map(g => String.fromCodePoint(g.codePoint));
      if (letters.length) {
        choices.push(letters.join(''));
        choices.push(letters.length === 1 ? letters[0].repeat(3) : letters.reverse().join(''));
      }
    }
    byId('shuffle').toggleAttribute('disabled', choices.length < 2);
    return choices.length ? choices[this.index % choices.length] : '';
  }

  private toggle(show: boolean) {
    this.guides = show;
    byId('guidelines').hidden = !show;
    pressed(byId('guides'), show);
  }

  private align(dir: Alignment) {
    this.alignment = dir;
    this.text.style.textAlign = dir;
    for (const d of directions) pressed(byId('align-' + d), d === dir);
  }

  private updateSize() {
    if (!this.manual && this.area.clientWidth) {
      this.size.value = String(Math.min(88, Math.floor((this.area.clientWidth - 46) / 10.8)));
    }
    const size = this.size.valueAsNumber;
    this.area.style.setProperty('--font-size', size + 'px');
    this.size.style.setProperty('--progress', ((size - 16) / 128) * 100 + '%');
    byId('size-label').textContent = size + ' px';
  }

  async refresh() {
    const id = ++this.generation;
    const project = this.project();
    const { baseline, capLine, xLine } = project.settings;
    this.area.style.setProperty('--cap', capLine / GRID + '');
    this.area.style.setProperty('--mean', xLine / GRID + '');
    this.area.style.setProperty('--base', baseline / GRID + '');
    this.updateSize();
    const map = new Map(project.glyphs.map(g => [g.codePoint, g]));
    if (this.automaticText) this.text.value = this.example(map);
    const codes = [...new Set([...this.text.value].map(c => c.codePointAt(0)!))].sort((a, b) => a - b);
    const missing = codes.filter(cp => !map.has(cp) && !/\s/u.test(String.fromCodePoint(cp)));
    byId('missing').hidden = !missing.length;
    byId('missing').textContent = '未設定 ' + missing.length + ' 文字';
    byId('missing').title = missing.map(cp => String.fromCodePoint(cp)).join(' ');
    if (!codes.length) {
      if (this.face) document.fonts.delete(this.face);
      this.face = undefined;
      this.text.style.removeProperty('font-family');
      return;
    }
    try {
      // Building only the used glyphs keeps typing responsive for Japanese projects.
      const glyphs = codes.map(cp => map.get(cp) ?? placeholder(cp));
      const font = new FontFace('Specimen' + id, fontBytes({ ...project, glyphs }, 'ttf').buffer);
      await font.load();
      if (id !== this.generation) return;
      document.fonts.add(font);
      this.text.style.fontFamily = font.family + ', Yard, sans-serif';
      if (this.face) document.fonts.delete(this.face);
      this.face = font;
    } catch (error) {
      byId('missing').hidden = false;
      byId('missing').textContent = 'プレビューを作成できません';
      console.error(error);
    }
  }
}
