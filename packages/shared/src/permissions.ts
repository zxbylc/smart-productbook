/**
 * 最终下载权限计算（11.2 节）。
 * 严格度：禁止下载(0) > 密码下载(1) > 直接下载(2)。
 * 统一收紧只能更严、不能更松；放宽必须经逐项覆盖界面单独确认。
 */

import type { DownloadPolicy, PolicyOverride } from './types/common';

const RANK: Record<DownloadPolicy, number> = {
  forbidden: 0,
  password: 1,
  direct: 2,
};

const BY_RANK: Record<number, DownloadPolicy> = {
  0: 'forbidden',
  1: 'password',
  2: 'direct',
};

/**
 * 统一范围操作时的最终策略：取产品策略与覆盖策略中更严格者（min rank）。
 * 这保证“统一密码”时原本禁止的仍禁止，“统一直接”时不会放宽原本禁止/需密码的产品。
 */
export function computeFinalPolicy(base: DownloadPolicy, override: PolicyOverride): DownloadPolicy {
  if (override === 'keep') return base;
  return BY_RANK[Math.min(RANK[base], RANK[override])];
}

/**
 * 逐项覆盖界面中，管理员明确确认放宽到目标策略。
 * 仅当显式记录 relaxed=true 且单独确认时才允许；返回的放宽项必须在 UI 清楚标红。
 */
export function explicitOverridePolicy(base: DownloadPolicy, target: DownloadPolicy): {
  policy: DownloadPolicy;
  relaxed: boolean;
  tightened: boolean;
} {
  const relaxed = RANK[target] > RANK[base];
  const tightened = RANK[target] < RANK[base];
  return { policy: target, relaxed, tightened };
}

/** 判断从 base 到 target 是否构成放宽（需要二次确认）。 */
export function isRelaxing(base: DownloadPolicy, target: DownloadPolicy): boolean {
  return RANK[target] > RANK[base];
}

export function policyRank(p: DownloadPolicy): number {
  return RANK[p];
}

export const POLICY_LABEL: Record<DownloadPolicy, string> = {
  forbidden: '禁止下载',
  password: '密码下载',
  direct: '直接下载',
};
