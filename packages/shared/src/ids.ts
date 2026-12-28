/**
 * 稳定 ID 生成。产品/分类/实体 ID 一经生成不随改名、移动分类、文件名变化而变化。
 * 在 Node 与浏览器环境都可运行；ID 主要由主进程/服务端生成。
 */

type CryptoLike = {
  randomUUID?: () => string;
  getRandomValues?: (arr: Uint8Array) => Uint8Array;
};

function cryptoApi(): CryptoLike | undefined {
  return (globalThis as { crypto?: CryptoLike }).crypto;
}

function randomUuid(): string {
  const c = cryptoApi();
  if (c && typeof c.randomUUID === 'function') {
    return c.randomUUID();
  }
  // 安全回退（非安全上下文）：v4 风格 UUID。
  const bytes = new Uint8Array(16);
  const g = cryptoApi();
  if (g && typeof g.getRandomValues === 'function') {
    g.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
}

/** 带前缀的稳定 ID，例如 `prod_xxx`、`cat_xxx`。 */
export function uid(prefix: string): string {
  return `${prefix}_${randomUuid().replace(/-/g, '')}`;
}

export const idPrefixes = {
  product: 'prod',
  modelVersion: 'mv',
  asset: 'asset',
  category: 'cat',
  paramDef: 'pdef',
  productParam: 'pp',
  price: 'price',
  case: 'case',
  caseRelation: 'cr',
  company: 'company',
  publication: 'pub',
  publicationItem: 'pi',
  share: 'share',
  grant: 'grant',
  audit: 'audit',
  user: 'user',
  task: 'task',
  backup: 'backup',
} as const;
