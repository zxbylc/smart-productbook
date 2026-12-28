import { useEffect, useMemo, useState } from 'react';
import type { PublicCategory, PublicProduct } from '@productbook/shared';
import { IconBox, IconHome, IconRoller, IconColumns, IconDisk, IconRobot } from '../icons';

interface Props {
  /** 编辑工作台默认折叠，客户端保持原有默认展开行为。 */
  defaultExpandAll?: boolean;
  categories: PublicCategory[];
  products: PublicProduct[];
  selectedCategoryId: string | null; // null = 全部产品
  onSelect: (id: string | null) => void;
}

const CAT_ICONS = [IconHome, IconRoller, IconColumns, IconDisk, IconRobot];

/** 深色左侧分类树：三级分类（产品线 > 系列 > 规格/功能类别），支持展开/收起。 */
export function CategoryTree({ categories, products, selectedCategoryId, onSelect, defaultExpandAll = true }: Props) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const childrenOf = useMemo(() => {
    const map = new Map<string | null, PublicCategory[]>();
    for (const c of categories) {
      const key = c.parentId ?? null;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(c);
    }
    for (const list of map.values()) list.sort((a, b) => a.sort - b.sort);
    return map;
  }, [categories]);

  const directCount = useMemo(() => {
    const map = new Map<string | null, number>();
    map.set(null, products.length);
    for (const p of products) {
      const cid = p.categoryId ?? null;
      map.set(cid, (map.get(cid) ?? 0) + 1);
    }
    return map;
  }, [products]);

  const totalCount = useMemo(() => {
    const cache = new Map<string, number>();
    const calc = (id: string): number => {
      if (cache.has(id)) return cache.get(id)!;
      let n = directCount.get(id) ?? 0;
      for (const child of childrenOf.get(id) ?? []) n += calc(child.id);
      cache.set(id, n);
      return n;
    };
    for (const c of categories) calc(c.id);
    return cache;
  }, [categories, childrenOf, directCount]);

  useEffect(() => {
    if (!defaultExpandAll || open.size) return;
    const ids = new Set<string>();
    for (const c of categories) if ((childrenOf.get(c.id) ?? []).length) ids.add(c.id);
    if (ids.size) setOpen(ids);
  }, [categories, childrenOf, open.size, defaultExpandAll]);

  const toggle = (id: string) => setOpen((s) => {
    const n = new Set(s);
    n.has(id) ? n.delete(id) : n.add(id);
    return n;
  });

  const item = (id: string | null, name: string, Icon: typeof IconBox, depth: number, hasChildren: boolean, count: number) => {
    const active = selectedCategoryId === id;
    return (
      <button key={id ?? 'all'} className={`pb-cat-item ${active ? 'active' : ''}`} style={{ paddingLeft: 10 + depth * 16 }} onClick={() => onSelect(id)}>
        {hasChildren ? (
          <span onClick={(e) => { e.stopPropagation(); toggle(id!); }} style={{ width: 14, flex: '0 0 14px', opacity: 0.7, fontSize: 10 }}>{open.has(id!) ? '▾' : '▸'}</span>
        ) : <span style={{ width: 14, flex: '0 0 14px' }} />}
        <Icon size={depth === 0 ? 17 : 14} />
        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>{name}</span>
        <span className="count">{count}</span>
      </button>
    );
  };

  const renderNode = (c: PublicCategory, depth: number): JSX.Element => {
    const kids = childrenOf.get(c.id) ?? [];
    return (
      <div key={c.id}>
        {item(c.id, c.name, CAT_ICONS[depth % CAT_ICONS.length], depth, kids.length > 0, totalCount.get(c.id) ?? 0)}
        {kids.length > 0 && open.has(c.id) && (
          <div>
            {kids.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <div className="pb-side-title"><IconBox size={16} />产品分类</div>
      {item(null, '全部产品', IconHome, 0, false, products.length)}
      {(childrenOf.get(null) ?? []).map((c) => renderNode(c, 0))}
    </>
  );
}
