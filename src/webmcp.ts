import { z } from 'zod';
import {
  codeSchema, glyphSchema, GRID, nameSchema, parseCode, settingsSchema, unicode, validationMessage,
  type Glyph, type Project, type Settings,
} from './model.ts';
import { browse, categories, type Category, type Filter } from './unicode.ts';
import { glyphSvg } from './font/geometry.ts';
import { gridSizes, type GridOptions } from './grid.ts';
import type { FontFormat } from './font/export.ts';

export type ToolHost = {
  project: () => Project;
  status: () => { selected: number | null; revision: string | null; repository: boolean; dirty: boolean; view: GridOptions };
  showList: (filter: Filter) => void;
  open: (code: number, view?: Partial<GridOptions>) => void;
  upsert: (glyphs: Glyph[]) => void;
  remove: (code: number) => void;
  configure: (settings: Partial<Settings> & { name?: string }) => void;
  create: (name: string) => void;
  save: () => Promise<unknown>;
  preview: (text: string, size?: number) => Promise<unknown>;
  export: (format: FontFormat, output: 'download' | 'base64') => unknown;
};
export type BrowserTool = {
  name: string;
  description: string;
  inputSchema: object;
  annotations: { readOnlyHint: boolean; untrustedContentHint: boolean };
  execute: (input: unknown, context?: { signal?: AbortSignal }) => Promise<string>;
};
type ModelContext = { registerTool: (tool: BrowserTool) => void | Promise<void> };

const cp = z.union([codeSchema, z.string().min(1).max(10)]).describe('Unicode scalar as a number, a single character, or U+0041.');
const code = (value: number | string) => {
  const parsed = typeof value === 'number' ? value : parseCode(value);
  if (parsed === undefined) throw new Error('Unicodeを指定してください。');
  return parsed;
};
const filterSchema = z.strictObject({
  category: z.enum(Object.keys(categories) as [Category, ...Category[]]).default('common'),
  status: z.enum(['all', 'set', 'empty']).default('all'),
  query: z.string().max(128).default('').describe('Overrides category. A character list, U+ code or range such as U+3040-U+309F.'),
  page: z.number().int().min(0).max(5000).default(0).describe('Zero-based page in a large block.'),
});
const viewSchema = z.strictObject({
  gridSize: z.number().int().refine(n => gridSizes.includes(n), 'グリッドのマス数を確認してください。')
    .describe('Cells per side: ' + gridSizes.join(', ') + '. Document coordinates still range from 0 to 32.').optional(),
  showGrid: z.boolean().optional(),
  showPaths: z.boolean().describe('Show the paths and points of unselected strokes too.').optional(),
  snap: z.boolean().describe('Snap manual drawing to the selected grid.').optional(),
});

export function browserTools(host: ToolHost) {
  const tools: BrowserTool[] = [];
  function add<S extends z.ZodType>(
    name: string, description: string, schema: S,
    run: (args: z.output<S>) => unknown, readOnlyHint = false,
  ) {
    tools.push({
      name: 'fontyard_' + name,
      description,
      inputSchema: z.toJSONSchema(schema, { io: 'input', target: 'draft-07' }),
      annotations: { readOnlyHint, untrustedContentHint: true },
      async execute(input, options) {
        options?.signal?.throwIfAborted();
        try {
          return JSON.stringify(await run(schema.parse(input ?? {})));
        } catch (error) {
          options?.signal?.throwIfAborted();
          const detail = error instanceof z.ZodError ? validationMessage(error) :
            error instanceof Error ? error.message : String(error);
          return JSON.stringify({ isError: true, error: detail });
        }
      },
    });
  }
  function projectSummary() {
    const { name, settings, version, glyphs } = host.project();
    return { version, name, settings, glyphCount: glyphs.length, gridSize: GRID };
  }
  function get(codePoint: number) {
    const p = host.project();
    const glyph = p.glyphs.find(g => g.codePoint === codePoint);
    return { codePoint, unicode: unicode(codePoint), character: String.fromCodePoint(codePoint),
      assigned: !!glyph, glyph: glyph ?? null, svg: glyph ? glyphSvg(glyph, p.settings, false) : null };
  }
  function list(filter: Filter) {
    const { glyphs } = host.project();
    const { codes, ...counts } = browse(glyphs, filter);
    const assigned = new Set(glyphs.map(g => g.codePoint));
    return { ...counts, entries: codes.map(codePoint => ({ codePoint, unicode: unicode(codePoint),
      character: String.fromCodePoint(codePoint), assigned: assigned.has(codePoint) })) };
  }
  add('get_project', 'Read font metrics and save status. Set includeGlyphs to retrieve the editable project JSON.',
    z.strictObject({ includeGlyphs: z.boolean().default(false) }),
    ({ includeGlyphs }) => ({ ...host.status(), ...projectSummary(), project: includeGlyphs ? host.project() : undefined }), true);
  add('list_glyphs', 'List Unicode slots including unassigned entries, without changing the screen.', filterSchema, list, true);
  add('get_glyph', 'Read a glyph with editable paths and SVG. Omit codePoint for the open glyph.',
    z.strictObject({ codePoint: cp.optional() }), ({ codePoint }) => {
      const id = codePoint === undefined ? host.status().selected : code(codePoint);
      if (id === null) throw new Error('文字を選択してください。');
      return get(id);
    }, true);
  add('show_list', 'Switch to the glyph list with a character filter.', filterSchema, filter => {
    host.showList(filter); return list(filter);
  });
  add('open_glyph', 'Open a Unicode slot. Optionally set the editor grid and path display, remembered in this browser.',
    z.strictObject({ codePoint: cp, view: viewSchema.optional() }), ({ codePoint, view }) => {
      const id = code(codePoint);
      host.open(id, view);
      return { ...get(id), view: host.status().view };
    });
  const draw = 'Use numeric codePoint and advance in grid cells. Coordinates from (0,0) top left to (32,32) bottom right accept decimals regardless of the displayed grid or snap setting. Use {x,y,control:true} for a quadratic control. Omit the repeated first vertex for closed paths. Fill and cutout require closed:true. Save separately with fontyard_save_project.';
  add('upsert_glyph', 'Create or replace and open one glyph. ' + draw, z.strictObject({ glyph: glyphSchema }), ({ glyph }) => {
    host.upsert([glyph]); host.open(glyph.codePoint); return get(glyph.codePoint);
  });
  add('upsert_glyphs', 'Create or replace a batch as one undoable edit. ' + draw,
    z.strictObject({ glyphs: z.array(glyphSchema).min(1).max(256) }), ({ glyphs }) => {
      if (new Set(glyphs.map(g => g.codePoint)).size !== glyphs.length) throw new Error('Unicodeが重複しています。');
      host.upsert(glyphs); return projectSummary();
    });
  add('delete_glyph', 'Remove the glyph and leave the Unicode slot unassigned.', z.strictObject({ codePoint: cp }),
    ({ codePoint }) => { const id = code(codePoint); host.remove(id); return get(id); });
  add('configure_project', 'Set font name, default metrics and guides. Guide values are y coordinates in grid cells.',
    z.strictObject({ name: nameSchema.optional(), ...settingsSchema.partial().shape }), args => {
      host.configure(args); return projectSummary();
    });
  add('new_project', 'Replace the editor draft with an empty font. Confirm replacement explicitly. Does not write to the repository.',
    z.strictObject({ name: nameSchema, confirmReplace: z.literal(true) }), ({ name }) => {
      host.create(name); return projectSummary();
    });
  add('preview_text', 'Show a live specimen of the current font in the list view.',
    z.strictObject({ text: z.string().max(500).regex(/^[^\r\n]*$/), size: z.number().int().min(16).max(144).optional() }),
    ({ text, size }) => host.preview(text, size));
  add('save_project', 'Save current font to the connected local repository or, on a static site, to the browser draft.',
    z.strictObject({}), () => host.save());
  add('export_font', 'Export only assigned glyphs as a TrueType or WOFF font. Download a file or return its base64 data.',
    z.strictObject({ format: z.enum(['ttf', 'woff']).default('ttf'), output: z.enum(['download', 'base64']).default('download') }),
    ({ format, output }) => host.export(format, output));
  return tools;
}

export async function registerBrowserTools(host: ToolHost) {
  const context = (document as Document & { modelContext?: ModelContext }).modelContext ??
    (navigator as Navigator & { modelContext?: ModelContext }).modelContext;
  if (!context?.registerTool) return;
  for (const tool of browserTools(host)) await context.registerTool(tool);
}
