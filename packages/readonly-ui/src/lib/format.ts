/**
 * 展示用格式化工具：价格（四类）、文件大小。金额一律来自 shared 的 formatMinor（最小货币单位）。
 */
import { formatMinor } from '@productbook/shared';
import type { PublicPrice } from '@productbook/shared';

export interface PriceDisplay {
  /** 主价格文本（已带 ¥ / 起 / 区间），如 "¥12,800"、"¥9,000 起"、"¥8,000–¥12,000"、"询价"。 */
  text: string;
  /** 是否为真实价格；false = 询价/暂无价格。 */
  hasPrice: boolean;
  /** 计价单位文本（如 "套" / "台"），无则空串。 */
  unit: string;
  /** 是否含税。 */
  taxInclusive: boolean;
}

/** 四类价格：fixed 固定 / starting 起始（¥X起）/ range 区间（¥a–b）/ inquiry 询价。amountMinor 为 null 不显示 0 元。 */
export function formatPrice(price: PublicPrice | null): PriceDisplay {
  if (!price || price.type === 'inquiry' || price.amountMinor == null) {
    return { text: '询价', hasPrice: false, unit: price?.priceUnit ?? '', taxInclusive: price?.taxInclusive ?? false };
  }
  const lo = formatMinor(price.amountMinor, price.currency);
  if (price.type === 'fixed') {
    return { text: lo, hasPrice: true, unit: price.priceUnit, taxInclusive: price.taxInclusive };
  }
  if (price.type === 'starting') {
    return { text: `${lo} 起`, hasPrice: true, unit: price.priceUnit, taxInclusive: price.taxInclusive };
  }
  // range
  const hi = price.amountMaxMinor != null ? formatMinor(price.amountMaxMinor, price.currency) : '';
  return { text: hi ? `${lo} – ${hi}` : lo, hasPrice: true, unit: price.priceUnit, taxInclusive: price.taxInclusive };
}

/** 字节数 → 易读文本（24.6 MB / 812 KB）。 */
export function formatSize(bytes: number | undefined | null): string {
  const b = Number(bytes ?? 0);
  if (!Number.isFinite(b) || b <= 0) return '';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
