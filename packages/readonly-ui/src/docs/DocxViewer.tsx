import { useEffect, useRef, useState } from 'react';
import { renderAsync } from 'docx-preview';
import type { PublicAssetRef } from '@productbook/shared';
import { useBook } from '../context';

interface Props {
  asset: PublicAssetRef;
  fileName: string;
}

/** DOCX 本地渲染（docx-preview），不依赖客户 Office；失败时提示改用 PDF。 */
export function DocxViewer({ asset, fileName }: Props) {
  const { source } = useBook();
  const hostRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'fail'>('loading');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!asset.path) throw new Error('文件路径缺失');
        const buf = await source.getFile(asset.path);
        const blob = new Blob([buf], { type: asset.mime || 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
        if (cancelled || !hostRef.current) return;
        await renderAsync(blob, hostRef.current, undefined, {
          inWrapper: true,
          ignoreWidth: false,
          ignoreHeight: false,
          className: 'pb-docx',
        });
        if (!cancelled) setState('ok');
      } catch (e) {
        if (!cancelled) setState('fail');
      }
    })();
    return () => {
      cancelled = true;
      if (hostRef.current) hostRef.current.innerHTML = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset]);

  return (
    <div style={{ width: '100%' }}>
      <div className="pb-docviewer__stage" style={{ alignItems: 'flex-start' }}>
        {state === 'loading' && <div className="pb-state-card">正在渲染文档…</div>}
        {state === 'fail' && (
          <div className="pb-state-card">
            <div>DOCX 在线渲染失败</div>
            <div className="pb-state-sub">
              该文档无法在本地预览，请下载后用本地程序打开；如该产品提供了 PDF 版本，建议改用 PDF 查看。
            </div>
          </div>
        )}
        <div ref={hostRef} style={{ background: '#fff', width: '100%', maxWidth: 820, padding: 24 }} />
      </div>
      <div style={{ fontSize: 12, color: 'var(--pb-text-3)', padding: '0 16px 12px' }}>{fileName}（本地渲染，不依赖 Office）</div>
    </div>
  );
}
