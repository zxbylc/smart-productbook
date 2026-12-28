import type { DownloadOutcome } from '@productbook/shared';

export interface DownloadFeedback {
  ok: boolean;
  text: string;
  remainingAttempts?: number;
}

const REASON_TEXT: Record<string, string> = {
  wrong_password: '密码错误',
  forbidden: '该产品不提供 STEP 下载',
  expired: '下载链接已过期',
  revoked: '下载已被撤销',
  not_found: '文件不存在',
  rate_limited: '操作过于频繁，请稍后再试',
  io_error: '下载失败，请稍后重试',
};

/**
 * 统一处理 requestStepDownload / requestAttachmentDownload 的返回。
 * ok=true → 调用 outcome.saveAs 触发真实保存；否则翻译错误文案（含剩余尝试次数）。
 */
export async function runDownload(outcome: DownloadOutcome, suggestedName?: string): Promise<DownloadFeedback> {
  if (outcome.ok) {
    try {
      await outcome.saveAs(suggestedName ?? outcome.filename);
      return { ok: true, text: '已开始下载' };
    } catch (e) {
      return { ok: false, text: '保存失败：' + (e instanceof Error ? e.message : String(e)) };
    }
  }
  if (outcome.reason === 'cancelled') return { ok: true, text: '' };
  const base = REASON_TEXT[outcome.reason] ?? outcome.message ?? '下载失败';
  const text =
    outcome.reason === 'wrong_password' && outcome.remainingAttempts != null
      ? `${base}，还可尝试 ${outcome.remainingAttempts} 次`
      : outcome.message || base;
  return { ok: outcome.ok, text, remainingAttempts: outcome.remainingAttempts };
}
