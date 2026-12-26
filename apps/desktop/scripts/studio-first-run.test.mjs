// Run after building: node --test apps/desktop/scripts/studio-first-run.test.mjs
// Uses the real built host and fresh directories; it never reuses an existing project library.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createClient } from '@libsql/client/sqlite3';
import { chromium } from 'playwright-core';

async function stopHost(host) {
  if (host.exitCode !== null || host.signalCode !== null) return;
  host.kill();
  await Promise.race([once(host, 'close'), delay(5000)]);
  if (host.exitCode === null && host.signalCode === null) {
    host.kill('SIGKILL');
    await Promise.race([once(host, 'close'), delay(5000)]);
  }
}

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  server.close();
  await once(server, 'close');
  return port;
}

async function launch(t, directory, port, { exactPort = false } = {}) {
  const env = {
    ...process.env,
    HOST: '127.0.0.1',
    PUBLIC_HOST: '127.0.0.1',
    PORT: String(port),
    JARVIS_DATA_DIR: directory,
    JARVIS_LOG_DIR: join(directory, '..', 'logs')
  };
  if (exactPort) env.PUBLIC_PORT = String(port);
  else delete env.PUBLIC_PORT;
  delete env.JARVIS_DESKTOP_ROOT;
  const host = spawn(process.execPath, ['start-web.mjs'], {
    cwd: import.meta.dirname,
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  t.after(() => stopHost(host));
  let stdout = '', stderr = '';
  const stdoutChunks = [], stderrChunks = [];
  host.stdout.on('data', chunk => { stdoutChunks.push(Buffer.from(chunk)); stdout += chunk.toString('utf8'); });
  host.stderr.on('data', chunk => { stderrChunks.push(Buffer.from(chunk)); stderr += chunk.toString('utf8'); });
  const decodeLogs = () => {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    try { return { stdout: decoder.decode(Buffer.concat(stdoutChunks)), stderr: decoder.decode(Buffer.concat(stderrChunks)) }; }
    catch (error) { return { stdout: `${stdout}\nUTF-8 decode failed: ${error}`, stderr }; }
  };

  const expected = exactPort ? `http://127.0.0.1:${port}/` : undefined;
  const started = Date.now();
  while (Date.now() - started < 30000) {
    if (host.exitCode !== null || host.signalCode !== null) {
      throw new Error(`Studio exited before listening: ${host.exitCode ?? host.signalCode}\n${stdout}\n${stderr}`);
    }
    if (expected) {
      try {
        await fetch(new URL('health', expected));
        return { host, url: expected, logs: decodeLogs };
      } catch { /* Not listening yet. */ }
    } else {
      const announced = stdout.match(/preview: (http:\/\/127\.0\.0\.1:\d+\/)/)?.[1];
      if (announced) return { host, url: announced, logs: decodeLogs };
    }
    await delay(50);
  }
  throw new Error(`Studio did not become reachable\n${stdout}\n${stderr}`);
}

async function inspectFreshDatabase(filename, expectedTitle) {
  assert.ok((await stat(filename)).size > 0);
  const db = createClient({ url: `file:${filename}` });
  try {
    const tables = (await db.execute("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")).rows.map(row => String(row.name));
    assert.ok(tables.includes('projects'));
    assert.ok(tables.includes('project_revisions'));
    assert.ok(tables.includes('project_meta'));
    assert.ok(tables.includes('studio_chat_messages'));
    assert.equal((await db.execute("SELECT value FROM project_meta WHERE key='schema_version'")).rows[0]?.value, '1');
    const projects = (await db.execute('SELECT title FROM projects')).rows;
    if (expectedTitle === undefined) assert.deepEqual(projects, []);
    else assert.deepEqual(projects, [{ title: expectedTitle }]);
  } finally {
    db.close();
  }
}

async function projectApi(url, method = 'loadProjectLibrary') {
  return fetch(new URL('api/jarvis/video-studio', url), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-jarvis-studio': '1', origin: new URL(url).origin },
    body: JSON.stringify({ method })
  });
}

test('first run initializes SQLite before browser open and preserves a saved project across refresh and host restart', { timeout: 90000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'pi-studio-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const data = join(root, 'new studio', 'data');
  const filename = join(data, 'projects.sqlite');
  await assert.rejects(stat(filename), { code: 'ENOENT' });

  const occupied = createServer();
  occupied.listen(0, '127.0.0.1');
  await once(occupied, 'listening');
  const occupiedPort = occupied.address().port;
  const firstHost = await launch(t, data, occupiedPort).finally(() => occupied.close());
  assert.notEqual(Number(new URL(firstHost.url).port), occupiedPort);

  // Host initialization is part of startup: the database is complete before the first browser page exists.
  await inspectFreshDatabase(filename);
  const health = await fetch(new URL('health', firstHost.url));
  assert.equal(health.status, 200);
  const healthPayload = await health.json();
  assert.deepEqual(healthPayload, { ok: true, mode: 'studio', studioBridge: true });
  assert.equal(health.headers.get('cache-control'), 'no-store');
  for (let attempt = 0; attempt < 20 && !firstHost.logs().stdout.includes('完整 Studio（含本地项目库）'); attempt++) await delay(25);
  assert.match(firstHost.logs().stdout, /完整 Studio（含本地项目库）/);
  assert.doesNotMatch(firstHost.logs().stdout, /�|\?{3,}/);
  const libraryResponse = await projectApi(firstHost.url);
  assert.equal(libraryResponse.status, 200);
  assert.match(libraryResponse.headers.get('content-type'), /application\/json; charset=utf-8/i);
  assert.deepEqual(await libraryResponse.json(), { result: { projects: [], warnings: [] } });

  const browser = await chromium.launch({ channel: process.env.STUDIO_BROWSER_CHANNEL || 'chrome' });
  try {
    const name = '首次运行验收';
    const methods = new Set();
    async function openLibrary(url, width) {
      const page = await browser.newPage({ viewport: { width, height: 820 } });
      page.setDefaultTimeout(12000);
      page.on('response', response => {
        if (response.url() === `${url}api/jarvis/video-studio` && response.ok()) {
          try { methods.add(response.request().postDataJSON().method); } catch { /* Ignore unrelated responses. */ }
        }
      });
      const home = await page.goto(url);
      assert.equal(home.status(), 200);
      assert.match(home.headers()['content-type'], /text\/html; charset=utf-8/i);
      assert.equal(home.headers()['cache-control'], 'no-store');
      assert.equal(await page.locator('meta[charset="UTF-8" i]').count(), 1);
      await page.getByRole('button', { name: '进入项目中心' }).click();
      await page.getByRole('button', { name: '新建项目', disabled: false }).waitFor();
      assert.equal(await page.getByRole('alert').count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      return page;
    }

    const first = await openLibrary(firstHost.url, 1440);
    await first.getByText('还没有项目').waitFor();
    await first.getByRole('button', { name: '新建项目' }).click();
    await first.getByLabel('项目名称', { exact: true }).fill(name);
    const saved = first.waitForResponse(response => response.url() === `${firstHost.url}api/jarvis/video-studio` &&
      response.request().postDataJSON().method === 'saveStoredProject');
    await first.getByRole('button', { name: '创建并进入' }).click();
    assert.equal((await saved).status(), 200);
    await first.locator('.video-studio-workspace').waitFor();
    await inspectFreshDatabase(filename, name);
    const apiProjects = (await (await projectApi(firstHost.url)).json()).result.projects;
    assert.deepEqual(apiProjects.map(({ project }) => project.title), [name]);
    assert.equal(Buffer.from(apiProjects[0].project.title, 'utf8').toString('hex'), Buffer.from(name, 'utf8').toString('hex'));

    await first.reload();
    await first.getByRole('button', { name: '进入项目中心' }).click();
    await first.getByRole('heading', { name }).waitFor();
    assert.equal(await first.getByRole('alert').count(), 0);
    await first.close();

    await stopHost(firstHost.host);
    const restartPort = await freePort();
    const restarted = await launch(t, data, restartPort, { exactPort: true });
    assert.equal(restarted.url, `http://127.0.0.1:${restartPort}/`);
    await inspectFreshDatabase(filename, name);

    const next = await openLibrary(restarted.url, 390);
    await next.getByRole('heading', { name }).waitFor();
    await next.getByRole('button', { name: '进入工作区' }).click();
    await next.locator('.video-studio-workspace').waitFor();
    for (const method of ['loadProjectLibrary', 'loadProjectCatalog', 'saveStoredProject', 'getStoredProject']) {
      assert.ok(methods.has(method), `Missing successful call: ${method}`);
    }
  } finally {
    await browser.close();
  }
});

test('data-directory conflict keeps the host reachable with safe PROJECT_DATABASE_INIT diagnostics', { timeout: 60000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'pi-studio-db-failure-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const data = join(root, 'data-conflict');
  await writeFile(data, 'this file intentionally conflicts with the requested data directory');
  const port = await freePort();
  const failed = await launch(t, data, port, { exactPort: true });

  const health = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(health.status, 503);
  assert.equal(health.headers.get('cache-control'), 'no-store');
  const diagnosis = await health.json();
  assert.deepEqual({ ...diagnosis, message: '<safe>' }, {
    ok: false,
    mode: 'studio',
    studioBridge: false,
    code: 'PROJECT_DATABASE_INIT',
    message: '<safe>'
  });
  assert.equal(typeof diagnosis.message, 'string');
  assert.match(diagnosis.message, /项目数据库|数据目录/);
  assert.match(diagnosis.message, /检查|关闭|备份|释放|使用/);
  assert.doesNotMatch(diagnosis.message, /SQLITE_|ENOENT|EEXIST|node_modules|[A-Z]:\\/i);

  const api = await projectApi(failed.url);
  assert.equal(api.status, 503);
  assert.deepEqual(await api.json(), { code: 'PROJECT_DATABASE_INIT', error: diagnosis.message });

  const browser = await chromium.launch({ channel: process.env.STUDIO_BROWSER_CHANNEL || 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 760 } });
    page.setDefaultTimeout(12000);
    await page.goto(failed.url);
    await page.getByRole('button', { name: '进入项目中心' }).click();
    const alert = page.getByRole('alert');
    await alert.waitFor();
    assert.match(await alert.innerText(), new RegExp(diagnosis.message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(await alert.innerText(), /重试读取/);
  } finally {
    await browser.close();
  }

  const logs = failed.logs();
  assert.match(`${logs.stdout}\n${logs.stderr}`, /项目数据库初始化失败|操作建议/);
});
