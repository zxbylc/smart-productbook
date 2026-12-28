import { useState } from 'react';
import type { PublicAssetRef } from '@productbook/shared';
import { useAssetUrl } from '../lib/asset';
import { IconClose, IconSearch } from '../icons';

interface Props {
  asset: PublicAssetRef;
  fileName: string;
}

/** 海报图片查看器：缩放 / 全屏 / 关闭。 */
export function ImageViewer({ asset, fileName }: Props) {
  const url = useAssetUrl(asset);
  const [zoom, setZoom] = useState(1);

  const toggleFullscreen = () => {
    const stage = document.querySelector('.pb-docviewer__stage');
    if (!stage) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.requestFullscreen?.();
  };

  return (
    <div style={{ width: '100%', display: 'flex', flexDirection: 'column' }}>
      <div className="pb-pdf-controls" style={{ padding: '8px 16px', background: '#fff', borderBottom: '1px solid var(--pb-border)' }}>
        <button className="pb-btn pb-btn-ghost pb-btn-sm" onClick={() => setZoom((z) => Math.max(0.3, z - 0.2))}>
          缩小
        </button>
        <button className="pb-btn pb-btn-ghost pb-btn-sm" onClick={() => setZoom((z) => Math.min(4, z + 0.2))}>
          放大
        </button>
        <button className="pb-btn pb-btn-secondary pb-btn-sm" onClick={() => setZoom(1)}>
          适应窗口
        </button>
        <button className="pb-btn pb-btn-ghost pb-btn-sm" onClick={toggleFullscreen}>
          全屏
        </button>
      </div>
      <div className="pb-docviewer__stage">
        {url ? (
          <img src={url} alt={fileName} style={{ transform: `scale(${zoom})`, transition: 'transform .15s' }} />
        ) : (
          <div className="pb-state-card">
            <IconSearch size={30} />
            <div>图片加载中…</div>
          </div>
        )}
      </div>
      <div style={{ fontSize: 12, color: 'var(--pb-text-3)', padding: '0 16px 12px' }}>{fileName}</div>
    </div>
  );
}
