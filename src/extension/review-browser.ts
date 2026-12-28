/** 浏览器端仅使用 Web Crypto，在不支持摘要的环境中保留 CLI 复核路径。 */
import { buildLiveTask, LiveTask } from '../core/live-review';
import { ProjectCostReport } from '../core/types';
import {
  auditReviewForScenario,
  renderReviewPrompt,
  reviewScenarioId,
  ReviewResult,
  serializeReview,
} from '../core/review-shared';

async function scenarioId(payload: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (typeof subtle?.digest !== 'function') {
    throw new Error('当前环境不支持 Web Crypto，请在支持安全上下文的浏览器中打开，或使用 CLI review 命令。');
  }
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return reviewScenarioId(new Uint8Array(digest));
}

export async function createReviewPrompt(report: ProjectCostReport): Promise<string> {
  const payload = serializeReview(report);
  return renderReviewPrompt(payload, await scenarioId(payload));
}

export async function auditReview(report: ProjectCostReport, answer: unknown): Promise<ReviewResult> {
  const payload = serializeReview(report);
  const id = await scenarioId(payload);
  if (payload !== serializeReview(report)) {
    throw new Error('核验时工程或报价已变化，请重新生成任务。');
  }
  return auditReviewForScenario(report, answer, id);
}

export async function createLiveTask(report: ProjectCostReport): Promise<LiveTask> {
  const payload = serializeReview(report);
  const id = await scenarioId(payload);
  if (payload !== serializeReview(report)) throw new Error('工程已变化，请重新生成任务。');
  return buildLiveTask(report, id);
}
