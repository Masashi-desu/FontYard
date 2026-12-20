import { strict as assert } from 'node:assert';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { handleProject } from '../../server/local-api.ts';
import { readProject, RevisionConflict, updateProject } from '../../server/repository.ts';
import { newProject, serializeProject } from '../../src/model.ts';

async function temporaryProject(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'fontyard-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, file: join(dir, 'example.json') };
}

test('writing a project is atomic and preserves the original file on errors', async t => {
  const { file, dir } = await temporaryProject(t);
  const empty = await readProject(file);
  assert.equal(empty.revision, null);
  const initial = await updateProject(file, null, () => newProject('A'));
  assert.equal(await readFile(file, 'utf8'), serializeProject(initial.project));
  assert.deepEqual(await updateProject(file, initial.revision, p => p), initial);
  await assert.rejects(updateProject(file, initial.revision, p => ({ ...p, name: '' })));
  await assert.rejects(updateProject(file, null, () => newProject('B')), RevisionConflict);
  assert.deepEqual(await readProject(file), initial);
  assert.deepEqual(await readdir(dir), ['example.json']);
});

test('two overlapping saves of the same revision cannot overwrite each other', async t => {
  const { file } = await temporaryProject(t);
  const results = await Promise.allSettled(['A', 'B'].map(name => updateProject(file, null, () => newProject(name))));
  const wins = results.filter(r => r.status === 'fulfilled');
  const failures = results.filter(r => r.status === 'rejected');
  assert.equal(wins.length, 1);
  assert.equal(failures.length, 1);
  assert.ok(failures[0].reason instanceof RevisionConflict);
  assert.deepEqual(await readProject(file), wins[0].value);
});

test('loopback project API checks the editor origin, body and saved revision', async t => {
  const { file } = await temporaryProject(t);
  const server = createServer((req, res) => void handleProject(req, res, file));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const origin = 'http://127.0.0.1:' + address.port;
  const url = origin + '/api/project';
  const res = await fetch(url);
  assert.equal(res.headers.get('x-fontyard-api'), '1');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), { project: newProject(), revision: null });
  const headers = { 'Content-Type': 'application/json', 'X-FontYard-Client': 'editor', origin };
  const project = newProject('テスト');
  const body = JSON.stringify({ project, revision: null });
  const request = { method: 'PUT', headers, body };
  assert.equal((await fetch(url, { ...request, headers: { origin } })).status, 403);
  assert.equal((await fetch(url, { ...request, headers: { ...headers, origin: 'http://example.org' } })).status, 403);
  assert.equal((await fetch(url, { ...request, method: 'POST' })).status, 405);
  assert.equal((await fetch(url, { ...request, body: '{' })).status, 400);
  assert.equal((await fetch(url, { ...request, body: '{}' })).status, 400);
  const result = await fetch(url, request);
  assert.equal(result.status, 200);
  const { revision } = await result.json();
  assert.match(revision, /^[a-f0-9]{64}$/);
  assert.equal((await fetch(url, request)).status, 409);
  assert.deepEqual(await (await fetch(url)).json(), { project, revision });
});
