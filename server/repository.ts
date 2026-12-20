import { createHash, randomUUID } from 'node:crypto';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import lockfile from 'proper-lockfile';
import { newProject, serializeProject, validateProject, type Project } from '../src/model.ts';

export const defaultProjectFile = fileURLToPath(new URL('../fontyard.json', import.meta.url));

export function projectFile(): string {
  const override = process.env.FONTYARD_PROJECT_FILE;
  return override ? resolve(override) : defaultProjectFile;
}

export class RevisionConflict extends Error {
  constructor() {
    super('リポジトリのプロジェクトが更新されています。編集中のJSONをダウンロードしてから、最新のプロジェクトを開き直してください。');
  }
}

const hash = (contents: string) => createHash('sha256').update(contents).digest('hex');

export async function readProject(file: string): Promise<{ project: Project; revision: string | null }> {
  let contents: string;
  try {
    contents = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { project: newProject(), revision: null };
    throw error;
  }
  return { project: validateProject(JSON.parse(contents)), revision: hash(contents) };
}

export async function updateProject(
  file: string,
  expectedRevision: string | null,
  change: (current: Project) => Project,
) {
  const release = await lockfile.lock(file, {
    realpath: false,
    retries: { retries: 8, minTimeout: 25, maxTimeout: 250 },
  });
  try {
    const { project: current, revision } = await readProject(file);
    if (revision !== expectedRevision) throw new RevisionConflict();
    const project = validateProject(change(current));
    const contents = serializeProject(project);
    const nextRevision = hash(contents);
    if (nextRevision !== revision) {
      const temporary = resolve(dirname(file), `.${basename(file)}.${randomUUID()}.fontyard-tmp`);
      try {
        await writeFile(temporary, contents, { flag: 'wx' });
        await rename(temporary, file);
      } finally {
        await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
        });
      }
    }
    return { project, revision: nextRevision };
  } finally {
    await release();
  }
}
