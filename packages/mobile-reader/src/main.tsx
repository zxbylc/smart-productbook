import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ReadOnlyProductBook, buildAssemblyTree } from '@productbook/readonly-ui';
import type { ContentSource, DownloadOutcome, PublicationContent } from '@productbook/readonly-ui';
import { ReadOnlyViewer } from '@productbook/viewer';
import '@productbook/readonly-ui/styles.css';
import './mobile.css';
import './mobile-contact.css';
import './pc.css';
import './pc.js';

type InlineViewerWindow = Window & { __PB_DATA__?: PublicationContent; __PB_EMBED__?: string };

class StaticSource implements ContentSource {
  mode = 'online' as const;
  private cache: PublicationContent | null = null;

  async getContent(): Promise<PublicationContent> {
    if (this.cache) return this.cache;
    // 离线导出直接注入数据，避免依赖打包器每次变化的压缩变量名。
    const inline = (window as InlineViewerWindow).__PB_DATA__;
    if (inline) { this.cache = inline; return inline; }
    // no-cache：每次向服务器确认版本，内容没变时走 304（不再重复拉 30MB），发布新内容时立刻生效
    const r = await fetch('./data.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(`读取 data.json 失败：HTTP ${r.status}`);
    this.cache = await r.json() as PublicationContent;
    return this.cache;
  }

  async getFile(relPath: string): Promise<ArrayBuffer> {
    const r = await fetch(this.relative(relPath));
    if (!r.ok) throw new Error(`读取文件失败：${relPath}`);
    return await r.arrayBuffer();
  }

  async getFileUrl(relPath: string): Promise<string> {
    return this.relative(relPath);
  }

  private relative(relPath: string): string {
    return new URL(relPath, document.baseURI).href;
  }

  async requestStepDownload(): Promise<DownloadOutcome> {
    return { ok: false, reason: 'forbidden', message: '手机版不提供 STEP 原文件下载，请联系工程师获取。' };
  }

  async requestAttachmentDownload(): Promise<DownloadOutcome> {
    return { ok: false, reason: 'forbidden', message: '手机版暂不提供附件原文件下载，请联系工程师获取。' };
  }
}

function App({ initialProductId }: { initialProductId?: string | null }) {
  const [source] = useState(() => new StaticSource());
  const [error, setError] = useState('');
  useEffect(() => {
    source.getContent().catch((e) => setError(e?.message || String(e)));
  }, [source]);
  if (error) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, background: '#0b1f3a', color: '#fff', fontFamily: 'system-ui, sans-serif' }}>
        <div style={{ maxWidth: 520, textAlign: 'center' }}>
          <div style={{ fontSize: 44 }}>📱</div>
          <h2 style={{ margin: '12px 0 8px' }}>手机版产品书加载失败</h2>
          <p style={{ opacity: .8, lineHeight: 1.7, fontSize: 14 }}>{error}</p>
          <p style={{ opacity: .6, lineHeight: 1.7, fontSize: 12 }}>请确认 data.json 与 content 文件夹和 index.html 在同一目录，并通过网站/静态服务器访问。</p>
        </div>
      </div>
    );
  }
  return <ReadOnlyProductBook source={source} initialRoute={initialProductId ? { page: 'product', id: initialProductId } : { page: 'products' }} />;
}

/** 网页管理端内嵌的三维查看器：只渲染当前产品的三维装配视图。 */
function Embed3D({ productId }: { productId: string }) {
  const [source] = useState(() => new StaticSource());
  const [content, setContent] = useState<PublicationContent | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    source.getContent().then(setContent).catch((e) => setError(e?.message || String(e)));
  }, [source]);
  const product = content?.products.find((p) => p.id === productId);
  const model = product?.model;
  if (error) return <div className="pb-embed3d-msg">三维数据加载失败：{error}</div>;
  if (!content) return <div className="pb-embed3d-msg">正在加载三维模型…</div>;
  if (!product) return <div className="pb-embed3d-msg">未找到该产品的三维数据，请先保存并等待自动同步。</div>;
  const glbPath = model?.glbRef?.path;
  if (!model || !glbPath || !model.assembly) return <div className="pb-embed3d-msg">该产品暂无三维模型</div>;
  const assembly = buildAssemblyTree(model);
  return (
    <div className="pb-embed3d">
      <div className="pb-embed3d-head">
        <div><b>{product.name}</b><span>{product.modelCode || ''}</span></div>
        <span className="pb-embed3d-tag">只读三维预览</span>
      </div>
      <div className="pb-embed3d-stage">
        <ReadOnlyViewer
          getGlb={() => source.getFile(glbPath)}
          assembly={assembly}
          viewerKey={product.id}
          height="100%"
          enableTouch
          explodeSupported={model.explodeSupported}
          showToolbar
          showTree
          initialView="iso"
        />
      </div>
    </div>
  );
}

const params = new URLSearchParams(window.location.search);
const embedProductId = (window as InlineViewerWindow).__PB_EMBED__ || params.get('embed3d');
const deepProductId = params.get('product');
createRoot(document.getElementById('root')!).render(
  embedProductId ? <Embed3D productId={embedProductId} /> : <App initialProductId={deepProductId} />,
);
