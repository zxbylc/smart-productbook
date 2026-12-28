/**
 * 金额定点数工具。金额一律以最小货币单位整数（分）存储，禁止浮点累加。
 * 支持人民币等多币种、元每台/元每套等计价单位（计价单位作为独立字段，不参与运算）。
 */

export interface CurrencySpec {
  code: string;
  symbol: string;
  /** 小数位数，例如人民币 2（分）。 */
  decimals: number;
  name: string;
}

export const CURRENCIES: Record<string, CurrencySpec> = {
  CNY: { code: 'CNY', symbol: '¥', decimals: 2, name: '人民币' },
  USD: { code: 'USD', symbol: '$', decimals: 2, name: '美元' },
  EUR: { code: 'EUR', symbol: '€', decimals: 2, name: '欧元' },
  JPY: { code: 'JPY', symbol: '¥', decimals: 0, name: '日元' },
};

export function currencyOf(code: string): CurrencySpec {
  return CURRENCIES[code] ?? { code, symbol: '', decimals: 2, name: code };
}

/** 将文本金额解析为最小货币单位整数。非法或负数返回错误。 */
export function parseMinor(text: string, currency = 'CNY'): { ok: true; minor: number } | { ok: false; message: string } {
  if (text === null || text === undefined) return { ok: false, message: '金额为空' };
  const s = String(text).trim().replace(/[,，\s]/g, '').replace(/^[¥$€￥]/, '');
  if (s === '') return { ok: false, message: '金额为空' };
  if (!/^-?\d+(\.\d+)?$/.test(s)) return { ok: false, message: `金额格式不正确：${text}` };
  const decimals = currencyOf(currency).decimals;
  const neg = s.startsWith('-');
  const body = neg ? s.slice(1) : s;
  const [intPart = '', fracPart = ''] = body.split('.');
  if (fracPart.length > decimals) return { ok: false, message: `金额小数位超过 ${decimals} 位：${text}` };
  const frac = (fracPart + '0'.repeat(decimals)).slice(0, decimals);
  let minor = Number(intPart || '0') * Math.pow(10, decimals) + (frac ? Number(frac) : 0);
  if (!Number.isSafeInteger(minor)) return { ok: false, message: '金额过大' };
  if (neg) minor = -minor;
  if (minor < 0) return { ok: false, message: '金额不能为负' };
  return { ok: true, minor };
}

/** 最小单位整数格式化为显示字符串（不四舍五入，存储即精确）。 */
export function formatMinor(minor: number, currency = 'CNY'): string {
  const spec = currencyOf(currency);
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const factor = Math.pow(10, spec.decimals);
  const int = Math.floor(abs / factor);
  const frac = abs % factor;
  const intText = int.toLocaleString('zh-CN');
  let text = intText;
  if (spec.decimals > 0) {
    text += '.' + String(frac).padStart(spec.decimals, '0');
  }
  return `${neg ? '-' : ''}${spec.symbol ? spec.symbol + ' ' : ''}${text}`;
}

/** 比较两个金额，返回 -1/0/1。 */
export function compareMinor(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 非负校验。 */
export function isNonNegative(minor: number): boolean {
  return Number.isSafeInteger(minor) && minor >= 0;
}
