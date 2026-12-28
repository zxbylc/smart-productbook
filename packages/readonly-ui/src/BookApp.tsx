import { useEffect, useMemo, useState } from 'react';
import type {
  ContentManifest, ContentSource, PublicationContent, VerifyResult,
} from '@productbook/shared';
import { BookContext } from './context';
import { TopNav, type TopPageKey } from './shell/TopNav';
import { CategoryTree } from './shell/CategoryTree';
import { ProductsPage } from './pages/ProductsPage';
import { ProductDetailPage } from './pages/ProductDetailPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { ContactPage } from './pages/ContactPage';
import { VerifyFailScreen } from './offline/VerifyFailScreen';

export type BookRoute =
  | { page: 'products' }
  | { page: 'product'; id: string }
  | { page: 'projects'; caseId?: string | null }
  | { page: 'contact' };

export interface ReadOnlyProductBookProps {
  /** 三端取数协议（管理端预览 / 离线阅读器 / 在线浏览器）。 */
  source: ContentSource;
  /** 离线包 manifest（offline 模式验签用）。 */
  manifest?: ContentManifest | null;
  /** 注入的验签函数（offline 模式打开前调用）。 */
  verify?: (manifest: ContentManifest) => Promise<VerifyResult>;
  initialRoute?: BookRoute;
}

function toTopKey(route: BookRoute): TopPageKey {
  if (route.page === 'product') return 'products';
  return route.page;
}

/** 只读产品书外壳：深色顶栏 + 深色分类树 + 主区页签切换；三端同一组件。 */
export function ReadOnlyProductBook({ source, manifest, verify, initialRoute }: ReadOnlyProductBookProps) {
  const [content, setContent] = useState<PublicationContent | null>(null);
  const [loadError, setLoadError] = useState('');
  const [verifyFail, setVerifyFail] = useState<string | null>(null);
  const [route, setRoute] = useState<BookRoute>(initialRoute ?? { page: 'products' });
  const [categoryId, setCategoryId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // 离线模式：打开内容前先验签
        if (source.mode === 'offline' && verify && manifest) {
          const r = await verify(manifest);
          if (cancelled) return;
          if (!r.ok) {
            setVerifyFail(r.message);
            return;
          }
        }
        const c = await source.getContent();
        if (cancelled) return;
        setContent(c);
      } catch (e) {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  // 注意：hooks 必须位于任何早退之前，否则首渲染（content=null）与加载后 hooks 数量不一致。
  const categoryScope = useMemo(() => {
    if (!content) return null;
    if (categoryId == null) return null;
    const ids = new Set<string>([categoryId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const c of content.categories) {
        if (c.parentId && ids.has(c.parentId) && !ids.has(c.id)) { ids.add(c.id); grew = true; }
      }
    }
    return ids;
  }, [content, categoryId]);
  const productsInCategory = useMemo(
    () => (content ? (categoryId == null ? content.products : content.products.filter((p) => categoryScope?.has(p.categoryId ?? '') ?? false)) : []),
    [content, categoryId, categoryScope],
  );
  const categoryTitle = useMemo(() => {
    if (!content) return '全部产品';
    if (categoryId == null) return '全部产品';
    return content.categories.find((c) => c.id === categoryId)?.name ?? '全部产品';
  }, [content, categoryId]);

  if (verifyFail != null) return <VerifyFailScreen message={verifyFail} />;

  if (loadError) {
    return (
      <div className="pb-verify-fail">
        <h2>内容加载失败</h2>
        <p>{loadError}</p>
      </div>
    );
  }

  if (!content) {
    return (
      <div className="pb-verify-fail">
        <div className="pb-spinner" style={{ width: 34, height: 34, border: '3px solid rgba(255,255,255,.2)', borderTopColor: '#fff', borderRadius: '50%' }} />
        <p>正在加载产品书…</p>
      </div>
    );
  }

  const value = { source, content };
  const topKey = toTopKey(route);
  const showSide = route.page === 'products' || route.page === 'product';

  const navigateTop = (key: TopPageKey) => {
    setRoute(key === 'products' ? { page: 'products' } : { page: key });
  };

  const openProduct = (id: string) => {
    setRoute({ page: 'product', id });
  };
  const openCase = (caseId: string) => {
    setRoute({ page: 'projects', caseId });
  };

  const activeProduct = route.page === 'product' ? content.products.find((p) => p.id === route.id) : null;

  return (
    <BookContext.Provider value={value}>
      <div className="pb-client">
        <TopNav active={topKey} onNavigate={navigateTop} />
        <div className="pb-client__body">
          {showSide && (
            <aside className="pb-client__side">
              <CategoryTree
                categories={content.categories}
                products={content.products}
                selectedCategoryId={categoryId}
                onSelect={(id) => { setCategoryId(id); setRoute({ page: 'products' }); }}
              />
            </aside>
          )}
          <main className="pb-client__main">
            {route.page === 'products' && (
              <ProductsPage products={productsInCategory} categoryTitle={categoryTitle} onOpenProduct={openProduct} />
            )}
            {route.page === 'product' && activeProduct && (
              <ProductDetailPage product={activeProduct} onOpenCase={openCase} />
            )}
            {route.page === 'product' && !activeProduct && (
              <div className="pb-empty">
                <div className="ico">∅</div>
                <div>未找到该产品</div>
                <button className="pb-btn pb-btn-primary" style={{ marginTop: 16 }} onClick={() => setRoute({ page: 'products' })}>
                  返回产品列表
                </button>
              </div>
            )}
            {route.page === 'projects' && (
              <ProjectsPage
                initialCaseId={route.caseId ?? null}
                onOpenProduct={openProduct}
                onContact={() => setRoute({ page: 'contact' })}
              />
            )}
            {route.page === 'contact' && <ContactPage />}
          </main>
        </div>
      </div>
    </BookContext.Provider>
  );
}
