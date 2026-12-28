/** 产品联系人：默认仅内部可见，明确勾选后才进入客户发布快照。 */
export interface ProductContact {
  name: string;
  phone: string;
  wechat: string;
  email: string;
  publish: boolean;
}
export interface ProductContacts { engineer: ProductContact; sales: ProductContact }
export type PublicProductContacts = Partial<Record<keyof ProductContacts, Omit<ProductContact, 'publish'>>>;

export function normalizeProductContacts(value?: unknown): ProductContacts {
  if (value != null && (typeof value !== 'object' || Array.isArray(value))) throw new TypeError('联系人资料格式错误');
  const input = (value ?? {}) as Record<string, unknown>;
  const result = {} as ProductContacts;
  for (const role of ['engineer', 'sales'] as const) {
    const raw = input[role];
    if (raw != null && (typeof raw !== 'object' || Array.isArray(raw))) throw new TypeError('联系人资料格式错误');
    const r = (raw ?? {}) as Record<string, unknown>;
    const contact: ProductContact = { name: '', phone: '', wechat: '', email: '', publish: false };
    for (const [key, max] of [['name', 80], ['phone', 80], ['wechat', 100], ['email', 200]] as const) {
      if (r[key] != null && typeof r[key] !== 'string') throw new TypeError('联系人字段必须为文本');
      const text = ((r[key] ?? '') as string).trim();
      if (text.length > max) throw new TypeError(`联系人${key}不能超过 ${max} 个字符`);
      contact[key] = text;
    }
    if (r.publish != null && typeof r.publish !== 'boolean') throw new TypeError('联系人公开设置必须为布尔值');
    contact.publish = r.publish === true;
    result[role] = contact;
  }
  return result;
}

/** 对外严格白名单，绝不泄露未勾选公开的联系人。 */
export function publicProductContacts(value?: unknown): PublicProductContacts {
  const contacts = normalizeProductContacts(value);
  const result: PublicProductContacts = {};
  for (const role of ['engineer', 'sales'] as const) {
    const { publish, ...fields } = contacts[role];
    if (publish && Object.values(fields).some(Boolean)) result[role] = fields;
  }
  return result;
}
