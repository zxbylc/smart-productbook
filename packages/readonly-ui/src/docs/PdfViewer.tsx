import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
// 本地化 worker，断网可用
// @ts-ignore
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PublicAssetRef } from '@productbook/shared';
import { useBook } from '../context';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

interface Props {
  asset: PublicAssetRef;
  fileName: string;
}

const SCAN_MIN_CHARS = 20;

/** PDF 完全离线查看：翻页 / 跳页 / 缩放 / 全文检索 / 扫描件提示。 */
export function PdfViewer({ asset, fileName }: Props) {
  const { source } = useBook();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const docRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1.1);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [pageText, setPageText] = useState('');
  const [search, setSearch] = useState('');
  const [hits, setHits] = useState<{ page: number; excerpt: string }[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErr('');
    (async () => {
      try {
        if (!asset.path) throw new Error('文件路径缺失');
        const data = await source.getFile(asset.path);
        const doc = await pdfjsLib.getDocument({ data }).promise;
        if (cancelled) return;
        docRef.current = doc;
        setNumPages(doc.numPages);
        setPageNum(1);
        setLoading(false);
      } catch (e) {
        if (!cancelled) {
          setErr(e instanceof Error ? e.message : String(e));
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      docRef.current?.destroy();
      docRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset]);

  // 渲染当前页
  useEffect(() => {
    const doc = docRef.current;
    const canvas = canvasRef.current;
    if (!doc || !canvas) return;
    let cancelled = false;
    (async () => {
      try {
        const page = await doc.getPage(pageNum);
        const viewport = page.getViewport({ scale });
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: ctx, viewport }).promise;
        if (cancelled) return;
        const tc = await page.getTextContent();
        const text = tc.items.map((it: any) => it.str ?? '').join(' ');
        setPageText(text);
      } catch {
        /* 单页渲染失败忽略 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pageNum, scale, numPages]);

  const runSearch = async () => {
    const q = search.trim().toLowerCase();
    const doc = docRef.current;
    if (!doc || !q) {
      setHits([]);
      return;
    }
    const found: { page: number; excerpt: string }[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      const text = tc.items.map((it: any) => it.str ?? '').join(' ');
      const idx = text.toLowerCase().indexOf(q);
      if (idx >= 0) {
        found.push({ page: i, excerpt: text.slice(Math.max(0, idx - 20), idx + 40) });
        if (found.length >= 30) break;
      }
    }
    setHits(found);
  };

  const isScanned = pageText.trim().length < SCAN_MIN_CHARS;

  return (
    <div style={{ width: '100%' }}>
      <div className="pb-pdf-controls" style={{ padding: '8px 16px', background: '#fff', borderBottom: '1px solid var(--pb-border)' }}>
        <button className="pb-btn pb-btn-ghost pb-btn-sm" disabled={pageNum <= 1} onClick={() => setPageNum((p) => Math.max(1, p - 1))}>
          上一页
        </button>
        <span style={{ fontSize: 13 }}>
          <input
            className="pb-input"
            style={{ width: 56, height: 30, textAlign: 'center' }}
            value={pageNum}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) setPageNum(Math.min(numPages || 1, Math.max(1, n)));
            }}
          />{' '}
          / {numPages}
        </span>
        <button className="pb-btn pb-btn-ghost pb-btn-sm" disabled={pageNum >= numPages} onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}>
          下一页
        </button>
        <div className="pb-divider" style={{ margin: '0 6px' }} />
        <button className="pb-btn pb-btn-ghost pb-btn-sm" onClick={() => setScale((s) => Math.max(0.5, s - 0.2))}>
          缩小
        </button>
        <button className="pb-btn pb-btn-ghost pb-btn-sm" onClick={() => setScale((s) => Math.min(3, s + 0.2))}>
          放大
        </button>
        <div className="pb-divider" style={{ margin: '0 6px' }} />
        <input
          className="pb-input"
          style={{ width: 200, height: 30 }}
          placeholder="全文检索…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && runSearch()}
        />
        <button className="pb-btn pb-btn-secondary pb-btn-sm" onClick={runSearch}>
          搜索
        </button>
      </div>

      {hits.length > 0 && (
        <div className="pb-search-hit">
          {hits.map((h, i) => (
            <div key={i} style={{ padding: '4px 0', cursor: 'pointer', color: 'var(--pb-blue)' }} onClick={() => setPageNum(h.page)}>
              第 {h.page} 页：…{h.excerpt}…
            </div>
          ))}
        </div>
      )}

      <div className="pb-docviewer__stage">
        {loading && <div className="pb-state-card">正在加载 PDF…</div>}
        {err && <div className="pb-state-card">PDF 加载失败：{err}</div>}
        {!loading && !err && (
          <canvas ref={canvasRef} className="pb-pdf-page" />
        )}
      </div>
      {!loading && !err && isScanned && (
        <div className="pb-info-bar" style={{ margin: '0 16px 12px' }}>
          该页可能为扫描件，无文本层（无法检索/复制文字，可直接查看图像）。
        </div>
      )}
      <div style={{ fontSize: 12, color: 'var(--pb-text-3)', padding: '0 16px 12px' }}>{fileName}</div>
    </div>
  );
}
