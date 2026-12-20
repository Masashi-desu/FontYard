import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { gzipSync, strToU8 } from 'fflate';
import { serializeProject, validateProject } from '../src/model.ts';
import { fontBytes } from '../src/font/export.ts';

const source = new URL('../fontyard.json', import.meta.url);
const target = new URL('../fonts/', import.meta.url);
const project = validateProject(JSON.parse(await readFile(source, 'utf8')));
await mkdir(target, { recursive: true });
// Keep an editable copy of the typeface used by the UI, independent of later
// edits to the repository project. A fixed mtime makes the archive reproducible.
const files = {
  'yard-sans.woff': fontBytes(project, 'woff'),
  'yard-sans.ttf': fontBytes(project, 'ttf'),
  'yard-sans.fontyard.gz': gzipSync(strToU8(serializeProject(project)), { mtime: 0 }),
};
console.log(project.name, project.glyphs.length, 'glyphs');
for (const [name, bytes] of Object.entries(files)) {
  await writeFile(new URL(name, target), bytes);
  console.log(name, bytes.length, 'bytes');
}
