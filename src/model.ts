import { z } from 'zod';

export const GRID = 32;
export const MAX_CODE = 0x10ffff;
export const MAX_GLYPHS = 65534;
export const isScalar = (code: number) =>
  Number.isInteger(code) && code >= 0 && code <= MAX_CODE && !(code >= 0xd800 && code <= 0xdfff);
export const unicode = (code: number) => 'U+' + code.toString(16).toUpperCase().padStart(4, '0');

export function parseCode(value: string): number | undefined {
  const text = [...value].length === 1 ? value : value.trim();
  const code = /^((U\+|0x)[0-9a-f]{1,6}|[0-9a-f]{4,6})$/i.test(text)
    ? parseInt(text.replace(/^U\+/i, ''), 16)
    : [...text].length === 1 ? text.codePointAt(0)! : NaN;
  if (isScalar(code)) return code;
}

export const nameSchema = z.string().trim().min(1).max(64).regex(/^[^\x00-\x1f\x7f]+$/u);
export const codeSchema = z.number().int().min(0).max(MAX_CODE).refine(isScalar, 'Unicodeの値が範囲外です。');
export const advanceSchema = z.number().min(0).max(48).describe('Horizontal advance in grid cells. Zero is allowed for combining marks.');
export const widthSchema = z.number().min(0.25).max(12);
export const capSchema = z.enum(['butt', 'round', 'square']);
const coord = z.number().min(0).max(GRID);
export const pointSchema = z.strictObject({
  x: coord,
  y: coord,
  control: z.literal(true).optional().describe('Quadratic Bézier control point between two anchors.'),
});
export const pathSchema = z.strictObject({
  points: z.array(pointSchema).min(2).max(512),
  closed: z.boolean().default(false),
  kind: z.enum(['stroke', 'fill', 'cutout']).default('stroke'),
  width: widthSchema.optional().describe('Stroke width override in cells.'),
  cap: capSchema.optional(),
}).superRefine(({ points, closed, kind }, ctx) => {
  const problem = (message: string) => ctx.addIssue({ code: 'custom', path: ['points'], message });
  if (!points.length) return;
  if (points[0].control || (!closed && points.at(-1)!.control) ||
    points.some((point, i) => point.control && points[i + 1]?.control)) {
    problem('曲線の制御点は頂点の間に1つだけ置けます。');
  }
  if (kind !== 'stroke' && !closed) problem('塗りと切り抜きには閉じたパスが必要です。');
  if (points.some((p, i) => {
    const next = points[i + 1] ?? (closed ? points[0] : null);
    return next && p.x === next.x && p.y === next.y;
  })) problem('隣り合う点を同じ位置に置くことはできません。');
  if (closed && points.length < 3) problem('閉じたパスには3点以上が必要です。');
});

export const glyphSchema = z.strictObject({
  codePoint: codeSchema,
  advance: advanceSchema,
  paths: z.array(pathSchema).max(256).describe('An empty array creates an intentional blank glyph, for example a space.'),
}).refine(g => g.paths.reduce((n, p) => n + p.points.length, 0) <= 4096, '1文字に置ける点は4096個までです。');

export const settingsSchema = z.strictObject({
  strokeWidth: widthSchema,
  cap: capSchema,
  defaultAdvance: advanceSchema,
  baseline: z.number().min(12).max(GRID),
  capLine: z.number().min(0).max(22),
  xLine: z.number().min(1).max(28),
});
export const projectSchema = z.strictObject({
  version: z.literal(1),
  name: nameSchema,
  settings: settingsSchema,
  glyphs: z.array(glyphSchema).max(MAX_GLYPHS),
}).superRefine(({ glyphs, settings }, ctx) => {
  if (!(settings.capLine < settings.xLine && settings.xLine < settings.baseline)) {
    ctx.addIssue({ code: 'custom', path: ['settings'], message: '上から大文字の上端、小文字の上端、ベースラインの順に指定してください。' });
  }
  const codes = new Set<number>();
  for (const [i, glyph] of glyphs.entries()) {
    if (codes.has(glyph.codePoint)) {
      ctx.addIssue({ code: 'custom', path: ['glyphs', i], message: unicode(glyph.codePoint) + ' が重複しています。' });
    }
    codes.add(glyph.codePoint);
  }
});

export type Point = z.infer<typeof pointSchema>;
export type Stroke = z.infer<typeof pathSchema>;
export type Glyph = z.infer<typeof glyphSchema>;
export type Settings = z.infer<typeof settingsSchema>;
export type Project = z.infer<typeof projectSchema>;
export const defaults: Settings = {
  strokeWidth: 3, cap: 'butt', defaultAdvance: 22, baseline: 26, capLine: 4, xLine: 10,
};

export function newProject(name = 'Untitled'): Project {
  return { version: 1, name: nameSchema.parse(name), settings: { ...defaults }, glyphs: [] };
}

export function newGlyph(codePoint: number, settings: Settings): Glyph {
  const char = String.fromCodePoint(codePoint);
  const full = /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Hangul}\u3000-\u303f\uff01-\uff60]/u.test(char);
  const advance = full ? GRID : codePoint === 32 || codePoint === 160 ? GRID / 4 : settings.defaultAdvance;
  return { codePoint, advance, paths: [] };
}

export function validationMessage(error: z.ZodError) {
  return error.issues.slice(0, 3).map(issue => issue.path.join('.') + ' ' + issue.message).join('\n');
}

export function validateProject(input: unknown): Project {
  const p = projectSchema.safeParse(input);
  if (!p.success) throw new Error(validationMessage(p.error));
  p.data.glyphs.sort((a, b) => a.codePoint - b.codePoint);
  return p.data;
}

// Structural sharing makes undo cheap even with a large font open.
export function replaceGlyphs(project: Project, changes: Glyph[]): Project {
  const next = new Map(project.glyphs.map(g => [g.codePoint, g]));
  for (const g of changes) next.set(g.codePoint, glyphSchema.parse(g));
  if (next.size > MAX_GLYPHS) throw new Error('1つのフォントには65,534文字まで登録できます。');
  return { ...project, glyphs: [...next.values()].sort((a, b) => a.codePoint - b.codePoint) };
}

export function withoutGlyph(project: Project, code: number): Project {
  return { ...project, glyphs: project.glyphs.filter(g => g.codePoint !== code) };
}

export function configure(project: Project, settings: Partial<Settings> & { name?: string }): Project {
  const { name = project.name, ...update } = settings;
  const base = validateProject({ ...project, name, settings: { ...project.settings, ...update }, glyphs: [] });
  return { ...base, glyphs: project.glyphs };
}

export function serializeProject(project: Project) {
  const { version, name, settings, glyphs } = project;
  const lines = glyphs.map(g => '    ' + JSON.stringify(g));
  return ['{', '  "version": ' + version + ',', '  "name": ' + JSON.stringify(name) + ',',
    '  "settings": ' + JSON.stringify(settings) + ',', '  "glyphs": [', lines.join(',\n'), '  ]', '}', ''].join('\n');
}
