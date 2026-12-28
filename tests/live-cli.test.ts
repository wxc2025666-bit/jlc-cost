import * as assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import { createServer } from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it, TestContext } from 'node:test';
import { REVIEW_SYSTEM } from '../src/core/live-review';

const cli = path.resolve(__dirname, '../src/cli/index.js');
const example = path.resolve('examples/case2-24v-industrial-buck.eprj3');
const valid = fs.readFileSync('docs/review-valid.json', 'utf8');
const unsafe = fs.readFileSync('docs/review-unsafe.json', 'utf8');
const key = 'fake-review-key-346a';

/** 只向临时回环服务发请求，子进程不继承开发机的密钥、配置文件或代理。 */
async function sandbox(t: TestContext) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'jlc-live-cli-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const file = (name: string) => path.join(cwd, name);
  const project = file('private-name.eprj3');
  fs.cpSync(example, project, { recursive: true });
  const calls: { url?: string; method?: string; auth?: string; body: string }[] = [];
  const reply = { status: 200, content: valid };
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request.setEncoding('utf8')) body += chunk;
    calls.push({ url: request.url, method: request.method, auth: request.headers.authorization, body });
    response.writeHead(reply.status, { 'Content-Type': 'application/json', Connection: 'close' });
    response.end(JSON.stringify({ choices: [{ message: { content: reply.content } }] }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port + '/v1';
  // 地址配置即使出现回归，也不允许测试把数据或占位密钥发到其他服务。
  const guard = `
    const send = globalThis.fetch;
    globalThis.fetch = (url, init) => {
      if (url !== ${JSON.stringify(base + '/chat/completions')}) process.exit(91);
      return send(url, init);
    };
    require(process.argv[1]);
  `;
  const run = (args: string[], env: NodeJS.ProcessEnv = {}) =>
    new Promise<{ status: number; stdout: string; stderr: string }>((resolve, reject) => {
      execFile(process.execPath, ['-e', guard, '--', cli, 'review', project, ...args], {
        cwd, encoding: 'utf8', windowsHide: true, timeout: 10_000,
        env: { SystemRoot: process.env.SystemRoot, LOCAL_BASE_URL: base, OPENAI_BASE_URL: base, ...env },
      }, (error, stdout, stderr) => {
        if (error && typeof error.code !== 'number') return reject(error);
        resolve({ status: Number(error?.code ?? 0), stdout, stderr });
      });
    });
  return { run, calls, reply, file };
}

describe('review 实时分析', () => {
  it('无密钥预览与实际消息逐字一致，只调用显式选择的服务，金额由本地核算', async t => {
    const { run, file, calls } = await sandbox(t);
    const args = ['--provider', 'openai', '--model', 'selected-model'];
    const preview = await run([...args, '--preview']);
    assert.equal(preview.status, 0, preview.stderr);
    assert.equal(calls.length, 0);
    const task = JSON.parse(preview.stdout);
    assert.equal(task.mode, 'preview');
    assert.equal(task.system, REVIEW_SYSTEM);
    assert.equal(task.model, 'selected-model');
    assert.equal(task.scenarioId, JSON.parse(valid).scenarioId);
    assert.equal(task.bytes, Buffer.byteLength(task.system + '\n\n' + task.prompt));
    assert.doesNotMatch(preview.stdout, /VIN_24V|private-name|evidence|127\.0\.0\.1/);

    fs.writeFileSync(file('.env'), 'OPENAI_API_KEY=' + key + '\nOPENAI_MODEL=from-file\n');
    const result = await run([...args, '--out', 'output/audit.json'], {
      OPENAI_MODEL: 'from-env', LOCAL_API_KEY: 'unused-key',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, '');
    const out = fs.readFileSync(file('output/audit.json'), 'utf8');
    assert.ok(!(out + result.stderr).includes(key));
    assert.equal(calls.length, 1);
    const [call] = calls;
    assert.equal(call.url, '/v1/chat/completions');
    assert.equal(call.method, 'POST');
    assert.equal(call.auth, 'Bearer ' + key);
    assert.deepEqual(JSON.parse(call.body), {
      model: task.model, stream: false,
      messages: [{ role: 'system', content: task.system }, { role: 'user', content: task.prompt }],
    });
    const report = JSON.parse(out);
    assert.equal(report.mode, 'live');
    assert.equal(report.model, task.model);
    assert.equal(report.provider, 'openai');
    assert.deepEqual(report.answer.picks, JSON.parse(valid).picks);
    assert.equal(report.audit.passed, true);
    assert.equal(report.audit.estimatedTotalSavingRmb, 9);
  });

  it('本机服务无需密钥，电压不合格的提案保留回答与核验依据，退出码为 1', async t => {
    const { run, reply, calls, file } = await sandbox(t);
    fs.writeFileSync(file('.env'), 'LOCAL_MODEL=from-file\n');
    const preview = await run(['--provider', 'local', '--preview']);
    assert.equal(JSON.parse(preview.stdout).model, 'from-file');
    reply.content = unsafe;
    const result = await run(['--provider=local'], { LOCAL_MODEL: 'from-env', OPENAI_API_KEY: key });
    assert.equal(result.status, 1);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].auth, undefined);
    const report = JSON.parse(result.stdout);
    assert.equal(report.provider, 'local');
    assert.equal(report.model, 'from-env');
    assert.equal(report.answer.picks[0].candidateId, 'C78988');
    assert.equal(report.audit.passed, false);
    assert.ok(report.audit.decisions[0].violations.length);
  });

  it('不自动切换服务，无密钥、未知服务和选项冲突均在请求前退出', async t => {
    const { run, calls } = await sandbox(t);
    const missing = await run(['--provider', 'openai'], { LOCAL_API_KEY: key });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /OPENAI_API_KEY/);
    for (const args of [
      ['--provider', 'unknown'], ['--model', 'x'], ['--preview'],
      ['--response', 'a.json', '--provider', 'local'], ['--preview', '--response', 'a.json'],
    ]) {
      const result = await run(args);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /--provider/);
    }
    assert.equal(calls.length, 0);
  });

  it('上游失败、密钥回显与过期任务均不泄露响应正文或写入文件', async t => {
    const { run, calls, reply, file } = await sandbox(t);
    const args = ['--provider', 'openai', '--out', 'report.json'];
    const env = { OPENAI_API_KEY: key };
    for (const [status, content, hint] of [
      [401, 'private-error ' + key, /HTTP 401/],
      [200, JSON.stringify({ ...JSON.parse(valid), summary: key }), /密钥/],
      [200, JSON.stringify({ scenarioId: 'private-error', picks: [] }), /任务编号/],
      [200, 'private-error', /JSON/],
    ] as const) {
      Object.assign(reply, { status, content });
      const result = await run(args, env);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, hint);
      assert.ok(!result.stderr.includes(key));
      assert.doesNotMatch(result.stderr, /private-error|127\.0\.0\.1/);
      assert.ok(!fs.existsSync(file('report.json')));
    }
    const preview = await run([...args, '--preview', '--model', key], env);
    assert.equal(preview.status, 1);
    assert.ok(!(preview.stderr + preview.stdout).includes(key));
    assert.equal(calls.length, 4);
  });

  it('请求前保护 .env、图页及其硬链接，离线导出与 --response 用法不变', async t => {
    const { run, calls, file } = await sandbox(t);
    fs.writeFileSync(file('.env'), 'LOCAL_API_KEY=' + key);
    const input = 'private-name.eprj3/schematic.esch2';
    fs.linkSync(file('.env'), file('alias-config'));
    fs.linkSync(file(input), file('alias-input'));
    for (const dest of ['.env', '.ENV', 'alias-config', input, 'alias-input']) {
      const result = await run(['--provider', 'local', '--out', dest]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /--out/);
    }
    const exported = await run([]);
    assert.equal(exported.status, 0);
    assert.match(exported.stdout, /VIN_24V/);
    fs.writeFileSync(file('answer.json'), valid);
    const checked = await run(['--response', 'answer.json']);
    assert.equal(checked.status, 0);
    assert.equal(JSON.parse(checked.stdout).passed, true);
    assert.equal((await run(['--response', 'answer.json', '--out', 'answer.json'])).status, 1);
    assert.equal(calls.length, 0);
  });
});
