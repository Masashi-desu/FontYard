import { gunzipSync, strFromU8 } from 'fflate';
import { z } from 'zod';
import sampleUrl from '../fonts/yard-sans.fontyard.gz?url';
import { validateProject, type Project } from './model.ts';

const key = 'fontyard.draft.v1:' + new URL('.', document.baseURI).pathname;
const revision = z.string().regex(/^[a-f0-9]{64}$/).nullable();
const draftSchema = z.object({ project: z.unknown(), revision, dirty: z.boolean() });
export type Draft = { project: Project; revision: string | null; dirty: boolean };
const apiUrl = new URL('api/project', document.baseURI);

export async function openSample() {
  const response = await fetch(sampleUrl, { cache: 'no-cache' });
  if (!response.ok) throw new Error('見本を開けません。');
  const bytes = new Uint8Array(await response.arrayBuffer());
  // A server may already have decoded the gzip content.
  const json = strFromU8(bytes[0] === 0x1f ? gunzipSync(bytes) : bytes);
  return validateProject(JSON.parse(json));
}

export function getPreference(name: string) {
  try { return localStorage.getItem('fontyard.' + name); } catch { return null; }
}

export function setPreference(name: string, value: string) {
  try { localStorage.setItem('fontyard.' + name, value); } catch { /* Preferences are optional. */ }
}

export function readDraft(): Draft | undefined {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const draft = draftSchema.parse(JSON.parse(raw));
      return { ...draft, project: validateProject(draft.project) };
    }
  } catch { return; }
}

export function writeDraft(draft: Draft): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(draft));
    return true;
  } catch { return false; }
}

async function readResponse(response: Response) {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'プロジェクトの保存に失敗しました。');
  return data;
}

export async function openRepository() {
  if (import.meta.env.MODE === 'pages') return null;
  const response = await fetch(apiUrl, { cache: 'no-store' });
  if (response.headers.get('X-FontYard-API') !== '1') return null;
  const data = await readResponse(response);
  return { project: validateProject(data.project), revision: revision.parse(data.revision) };
}

export async function saveRepository(project: Project, revision: string | null): Promise<string> {
  const response = await fetch(apiUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-FontYard-Client': 'editor' },
    body: JSON.stringify({ project, revision }),
  });
  const data = await readResponse(response);
  return z.string().parse(data.revision);
}

export function download(content: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function fileStem(name: string) {
  return name.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/\.+$/, '') || 'FontYard';
}
