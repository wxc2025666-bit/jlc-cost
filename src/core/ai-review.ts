/** Node.js 端使用同步摘要，任务与判定规则同浏览器共用。 */
import { createHash } from 'node:crypto';
import { buildLiveTask, LiveTask } from './live-review';
import { ProjectCostReport } from './types';
import {
  auditReviewForScenario,
  renderReviewPrompt,
  reviewScenarioId,
  ReviewResult,
  serializeReview,
} from './review-shared';

function scenarioId(payload: string): string {
  return reviewScenarioId(createHash('sha256').update(payload, 'utf8').digest());
}

export function createReviewPrompt(report: ProjectCostReport): string {
  const payload = serializeReview(report);
  return renderReviewPrompt(payload, scenarioId(payload));
}

export function auditReview(report: ProjectCostReport, answer: unknown): ReviewResult {
  return auditReviewForScenario(report, answer, scenarioId(serializeReview(report)));
}

export function createLiveTask(report: ProjectCostReport): LiveTask {
  const payload = serializeReview(report);
  const id = scenarioId(payload);
  return buildLiveTask(report, id);
}
