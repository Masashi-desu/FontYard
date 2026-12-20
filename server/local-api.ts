import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { z } from 'zod';
import { projectSchema, validationMessage } from '../src/model.ts';
import { projectFile, readProject, RevisionConflict, updateProject } from './repository.ts';

const writeSchema = z.strictObject({
  revision: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  project: projectSchema,
});
const loopback = /^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/;
const localAddresses = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const maxBytes = 16 * 1024 * 1024;

class RequestError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  let bytes = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBytes) {
      request.resume();
      throw new RequestError(413, 'プロジェクトファイルは16 MBまで保存できます。');
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError(400, 'JSONの形式が正しくありません。');
  }
}

function send(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-FontYard-API': '1',
  });
  response.end(JSON.stringify(body));
}

export async function handleProject(request: IncomingMessage, response: ServerResponse, file: string) {
  try {
    const host = request.headers.host ?? '';
    const origin = request.headers.origin;
    if (!loopback.test(host) || !localAddresses.has(request.socket.remoteAddress ?? '') ||
        (origin && origin !== `http://${host}`)) {
      throw new RequestError(403, 'リポジトリへのアクセスは同じローカルオリジンに限定されています。');
    }
    if (request.method === 'GET') {
      const { project, revision } = await readProject(file);
      send(response, 200, { project, revision });
      return;
    }
    if (request.method !== 'PUT') throw new RequestError(405, '許可されていない操作です。');
    if (origin !== `http://${host}` || request.headers['x-fontyard-client'] !== 'editor' ||
        request.headers['content-type']?.split(';')[0] !== 'application/json') {
      throw new RequestError(403, 'リポジトリへの書き込みはローカルエディターから実行してください。');
    }
    const result = writeSchema.safeParse(await readJson(request));
    if (!result.success) throw new RequestError(400, validationMessage(result.error));
    const { revision } = await updateProject(file, result.data.revision, () => result.data.project);
    send(response, 200, { revision });
  } catch (error) {
    if (error instanceof RequestError) {
      send(response, error.status, { error: error.message });
    } else if (error instanceof RevisionConflict) {
      send(response, 409, { error: error.message });
    } else {
      console.error('FontYard repository:', error);
      send(response, 500, { error: 'プロジェクトの読み書きに失敗しました。ターミナルのログを確認してください。' });
    }
  }
}

export function localProjectApi(): Plugin {
  const file = projectFile();
  return {
    name: 'fontyard-local-project',
    configureServer(server) {
      server.middlewares.use('/api/project', (request, response) => void handleProject(request, response, file));
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/project', (request, response) => void handleProject(request, response, file));
    },
  };
}
