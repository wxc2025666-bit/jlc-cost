import { LiveAnswer, LiveTask, parseLiveAnswer, REVIEW_SYSTEM, ReviewInputError } from '../core/live-review';
import { modelErrorHint, REVIEW_PROVIDERS } from '../core/model-client';
import { ProjectCostReport } from '../core/types';
import { ReviewResult } from '../core/review-shared';
import { auditReview, createLiveTask } from './review-browser';
import { showDecisions } from './review-dialog';
import { analyze, canSend, needsPair, paired } from './live-transport';

const el = (id: string) => document.getElementById('ai-' + id)!;
const field = (id: string) => el(id) as HTMLInputElement;
const button = (id: string) => el(id) as HTMLButtonElement;

function showAnswer(report: ProjectCostReport, answer: LiveAnswer, audit: ReviewResult) {
  const box = el('result');
  if (answer.picks.length) showDecisions(box, audit, report, answer.picks.map(p => p.reason), true);
  else {
    box.className = 'evidence';
    box.textContent = '模型未提议更换器件，本次没有计入节省金额。';
  }
  const advice = el('advice');
  advice.replaceChildren();
  function heading(text: string) {
    const node = document.createElement('b');
    node.textContent = text;
    advice.appendChild(node);
  }
  if (answer.summary) {
    heading('模型选型建议');
    advice.appendChild(document.createTextNode(answer.summary));
  }
  if (answer.checks.length) {
    heading('模型建议复核');
    const list = document.createElement('ul');
    for (const check of answer.checks) {
      const li = document.createElement('li');
      li.textContent = check;
      list.appendChild(li);
    }
    advice.appendChild(list);
  }
}

export function bindAnalysis(current: () => ProjectCostReport,
    save: (content: string, name: string, type: string) => void) {
  const dialog = el('dialog') as HTMLDialogElement;
  const select = el('provider') as HTMLSelectElement;
  const model = field('model');
  const key = field('key');
  const pair = field('pair');
  const bridge = el('bridge') as HTMLDetailsElement;
  const preview = el('preview') as HTMLDetailsElement;
  const send = button('send');
  const selected = () => REVIEW_PROVIDERS.find(p => p.id === select.value)!;
  for (const p of REVIEW_PROVIDERS) select.add(new Option(p.providerName, p.id));
  select.value = 'deepseek';
  let generation = 0;
  let task: LiveTask | undefined;
  let pending: AbortController | undefined;
  let progress: ReturnType<typeof setInterval> | undefined;
  let output: { mode: 'live'; provider: string; model: string; answer: LiveAnswer; audit: ReviewResult } | undefined;

  function message(value = '', css = 'danger') {
    el('status').className = css;
    el('status').textContent = value;
  }

  function configure() {
    const p = selected();
    const local = p.id === 'local';
    const relay = paired || needsPair || pair.value.trim() !== '';
    el('route').textContent = (paired ? '本机已配对' : relay ? '经本机启动器' : '直接连接') + ' → ' + p.defaultBaseUrl;
    el('note').textContent = '点击发送后，模型将收到位号、器件参数、用量、报价和电气条件。' +
      (local ? '请先启动本机兼容服务，填写已安装的模型 ID。' : '云端调用可能产生费用，请确认允许外发。') +
      '不会自动改图。';
    key.placeholder = local ? '本机服务无需认证时留空' : '填写 ' + p.providerName + ' 的 API Key';
    el('key-label').textContent = local ? 'API Key（可选）' : 'API Key';
    el('bridge-title').textContent = relay ? '使用本机启动器配对' : '连接受限？使用本机启动器';
  }

  function busy(running: boolean) {
    for (const control of [select, model, key, pair, button('offline')]) control.disabled = running;
    if (!canSend) key.disabled = pair.disabled = true;
    send.disabled = running || !task || !canSend;
    send.hidden = running;
    el('cancel').hidden = !running;
    if (!running) clearInterval(progress);
  }

  function setup() {
    el('setup').hidden = el('controls').hidden = false;
    el('answer').hidden = true;
    el('result').replaceChildren();
    el('advice').replaceChildren();
    el('meta').textContent = '';
    output = undefined;
    message();
    busy(false);
    dialog.scrollTop = 0;
  }

  function stop() {
    ++generation;
    pending?.abort();
    pending = undefined;
    busy(false);
  }

  function close() {
    const wasOpen = dialog.open;
    stop();
    task = undefined;
    key.value = pair.value = '';
    preview.open = bridge.open = false;
    el('messages').textContent = '';
    if (wasOpen) dialog.close();
    setup();
    return wasOpen;
  }

  select.onchange = () => {
    key.value = '';
    model.value = selected().defaultModel;
    if (task && canSend) message();
    configure();
  };
  model.value = selected().defaultModel;
  pair.oninput = configure;
  el('open').onclick = async () => {
    const id = ++generation;
    const report = current();
    setup();
    configure();
    bridge.hidden = paired;
    bridge.open = needsPair;
    el('info').textContent = [report.projectName, report.boardCount + ' 片',
      report.includeSmtChangeoverFee ? '含换料费' : '仅物料',
      report.pinOnly ? '仅同引脚' : '允许改版'].join(' · ');
    el('counts').textContent = '正在整理物料…';
    el('plan').textContent = '本地方案预计可省 ¥' + report.summary.estimatedTotalSavingRmb.toFixed(2);
    preview.hidden = true;
    dialog.showModal();
    try {
      const snapshot = await createLiveTask(report);
      if (id !== generation) return;
      task = snapshot;
      el('counts').textContent = '已匹配 ' + task.rows + ' 行物料 · ' + task.candidates + ' 个候选';
      el('preview-label').textContent = '预览发送内容 · ' + (task.bytes / 1024).toFixed(1) + ' KiB';
      el('messages').textContent = REVIEW_SYSTEM + '\n\n' + task.prompt;
      preview.hidden = false;
      if (!canSend) message('请下载面板在本机打开，或使用 EDA 插件。请勿在第三方网站填写密钥。');
      send.disabled = !canSend;
    } catch (error) {
      if (id !== generation) return;
      el('counts').textContent = '尚未生成分析任务';
      message(error instanceof Error ? error.message : '无法生成任务，请重新导入工程。');
    }
  };

  send.onclick = async () => {
    if (!task || !dialog.open || pending || !canSend) return;
    const snapshot = task;
    const report = current();
    const provider = selected();
    const modelId = model.value.trim();
    const apiKey = key.value.trim();
    if (!modelId) { message('请填写模型 ID。'); model.focus(); return; }
    if (!apiKey && provider.id !== 'local') {
      message('请填写自己的 API Key，或切换到本机模型、离线核验。'); key.focus(); return;
    }
    const id = ++generation;
    const controller = pending = new AbortController();
    const start = performance.now();
    const elapsed = () => ((performance.now() - start) / 1000).toFixed(1) + ' 秒';
    const tick = () => message('正在等待 ' + provider.providerName + ' 返回提案 · ' + elapsed(), 'working');
    busy(true);
    tick();
    progress = setInterval(tick, 1000);
    try {
      const text = await analyze({ providerId: provider.id, model: modelId, apiKey,
        prompt: snapshot.prompt }, pair.value, controller.signal);
      if (id !== generation) return;
      const answer = parseLiveAnswer(text, snapshot);
      if (apiKey && JSON.stringify(answer).includes(apiKey)) {
        throw new ReviewInputError('回答包含密钥信息，已拒绝显示。请更换该密钥。');
      }
      const audit = await auditReview(report, answer);
      if (id !== generation) return;
      if (report !== current() || snapshot.scenarioId !== audit.scenarioId) {
        throw new ReviewInputError('工程或报价已变化，请重新分析。');
      }
      output = { mode: 'live', provider: provider.id, model: modelId, answer, audit };
      showAnswer(report, answer, audit);
      el('meta').textContent = [provider.providerName, modelId, elapsed(), '实时响应'].join('  /  ');
      el('setup').hidden = el('controls').hidden = true;
      el('answer').hidden = false;
      message();
      dialog.scrollTop = 0;
      el('save').focus({ preventScroll: true });
    } catch (error) {
      if (id !== generation) return;
      const reason = error instanceof ReviewInputError ? error.message : modelErrorHint(error);
      const tip = !paired && !pair.value && reason.includes('连接异常')
        ? '。可运行 start-ai.cmd 后在新面板重试，或在上方填写配对码。' : '';
      message(reason + tip);
      el('status').scrollIntoView({ block: 'nearest' });
    } finally {
      if (id === generation) { pending = undefined; busy(false); }
    }
  };
  el('save').onclick = () => output && save(JSON.stringify(output, null, 2), 'costpilot-audit.json', 'application/json');
  el('replay').onclick = () => output && save(JSON.stringify(output.answer, null, 2), 'costpilot-proposal.json', 'application/json');
  el('back').onclick = setup;
  el('cancel').onclick = () => {
    stop();
    message('已停止等待。服务商可能已收到请求，本次回答将被丢弃。', 'evidence');
  };
  el('offline').onclick = () => { close(); document.getElementById('review-open')!.click(); };
  el('close').onclick = close;
  dialog.oncancel = (event) => { event.preventDefault(); close(); };
  window.addEventListener('pagehide', close);
  return () => dialog.open && close();
}
