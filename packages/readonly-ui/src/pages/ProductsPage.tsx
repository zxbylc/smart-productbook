import { useEffect, useMemo, useRef, useState } from 'react';
import type { PublicProduct } from '@productbook/shared';
import { formatPrice } from '../lib/format';
import { useAssetUrl } from '../lib/asset';
import { IconSearch, IconBox } from '../icons';

interface Props {
  products: PublicProduct[]; // 已按分类过滤
  categoryTitle?: string;
  onOpenProduct: (id: string) => void;
}

const PAGE_SIZE = 24;

function Cover({ product }: { product: PublicProduct }) {
  const url = useAssetUrl(product.coverRef);
  return (
    <div className="pb-pcard__cover">
      {url ? <img src={url} alt={product.name} /> : <IconBox size={36} className="ph" />}
    </div>
  );
}

/** 产品列表：搜索 + 卡片网格 + 下滑自动加载（“加载更多”按钮保留作兜底）。 */
export function ProductsPage({ products, categoryTitle, onOpenProduct }: Props) {
  const [kw, setKw] = useState('');
  const [visible, setVisible] = useState(PAGE_SIZE);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pagerRef = useRef<HTMLDivElement | null>(null);

  // 切换分类/产品集时回到第一页
  useEffect(() => {
    setVisible(PAGE_SIZE);
  }, [products]);

  const filtered = useMemo(() => {
    const q = kw.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.modelCode.toLowerCase().includes(q) ||
        (p.intro || '').toLowerCase().includes(q),
    );
  }, [products, kw]);

  const shown = filtered.slice(0, visible);
  const hasMore = visible < filtered.length;

  // 下滑自动加载：分页按钮进入可视区（含提前 600px）时自动加一页；
  // 每次 visible 变化会重建 observer，若按钮仍在可视区会继续追加，直到填满或加载完。
  useEffect(() => {
    const root = scrollRef.current;
    const target = pagerRef.current;
    if (!root || !target || !hasMore) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible((v) => Math.min(v + PAGE_SIZE, filtered.length));
        }
      },
      { root, rootMargin: '600px 0px', threshold: 0 },
    );
    io.observe(target);
    return () => io.disconnect();
  }, [hasMore, filtered.length, visible]);

  return (
    <div className="pb-client__scroll" ref={scrollRef}>
      <div className="pb-list-head">
        <h2>{categoryTitle || '全部产品'}</h2>
        <div className="pb-search-bar">
          <IconSearch size={16} />
          <input placeholder="搜索产品名称、型号…" value={kw} onChange={(e) => { setKw(e.target.value); setVisible(PAGE_SIZE); }} />
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="pb-empty">
          <div className="ico">🗂</div>
          <div>没有匹配的产品</div>
        </div>
      ) : (
        <div className="pb-product-grid">
          {shown.map((p) => {
            const price = formatPrice(p.price);
            return (
              <div className="pb-pcard" key={p.id} onClick={() => onOpenProduct(p.id)}>
                <Cover product={p} />
                <div className="pb-pcard__body">
                  <div className="pb-pcard__name">
                    {p.name}
                    {p.demoFlag && <span className="pb-badge-demo">演示数据</span>}
                  </div>
                  <div className="pb-pcard__model">{p.modelCode}</div>
                  <div className="pb-pcard__price">{price.hasPrice ? price.text : '询价'}</div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {hasMore && (
        <div className="pb-pager" ref={pagerRef}>
          <button className="pb-btn pb-btn-secondary" onClick={() => setVisible((v) => v + PAGE_SIZE)}>
            加载更多（还有 {filtered.length - visible} 个）
          </button>
        </div>
      )}
      {!hasMore && filtered.length > PAGE_SIZE && (
        <div className="pb-pager pb-pager--end">已显示全部 {filtered.length} 个产品</div>
      )}
    </div>
  );
}
