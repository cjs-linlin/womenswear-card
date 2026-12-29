import { MerchantStoreError } from '../errors.mjs';

export const AI_PIPELINE_QUEUE_LIMIT = 5;
export const AI_PIPELINE_MERCHANT_CONCURRENCY_LIMIT = 3;
export const AI_PIPELINE_MAX_KEYFRAMES = 5;
export const AI_PIPELINE_TERMINAL_STATUSES = Object.freeze(['pending_confirm', 'partial_failed', 'failed']);
export const AI_PIPELINE_RUNNING_STATUSES = Object.freeze(['extracting', 'flat_running', 'copy_running', 'model_running']);
export const AI_PIPELINE_STATUSES = Object.freeze(['queued', ...AI_PIPELINE_RUNNING_STATUSES, ...AI_PIPELINE_TERMINAL_STATUSES]);
export const AI_PIPELINE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
export const AI_PIPELINE_MODEL_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const AI_PIPELINE_POSE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const AI_PIPELINE_WORKER_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;
export const AI_PIPELINE_JOB_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
export const AI_PIPELINE_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const aiPipelineNotFound = () => new MerchantStoreError('ai_pipeline_not_found', 404, 'AI 上新任务不存在。');
export const aiPipelineConflict = () => new MerchantStoreError('ai_pipeline_conflict', 409, 'AI 上新任务状态已变化，请刷新后重试。');
export const aiPipelineQueueFull = () => new MerchantStoreError('ai_pipeline_queue_full', 429, 'AI 上新排队任务已达上限，请稍后再试。');
