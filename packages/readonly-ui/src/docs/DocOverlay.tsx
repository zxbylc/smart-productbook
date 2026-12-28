import { useState, type ReactNode } from 'react';
import type { PublicAssetRef } from '@productbook/shared';
import { useBook } from '../context';
import { runDownload } from '../download/helpers';
import { IconClose, IconDownload } from '../icons';

export interface DocTarget {
  name: string;
  kind: 'pdf' | 'docx' | 'image';
  /** 用于在线预览的文件引用（pdf/docx/image 本体）。 */
  ref: PublicAssetRef;
  /** 原件下载（说明书/海报独立开关）。 */
  originalRef?: PublicAssetRef | null;
  originalDownloadable?: boolean;
}

interface Props {
  target: DocTarget;
  onClose: () => void;
  children: ReactNode;
}

/** 文档查看覆盖层框架：顶栏（标题 + 原件下载 + 关闭）+ 内容。 */
export function DocOverlay({ target, onClose, children }: Props) {
  const { source } = useBook();
  const [dlMsg, setDlMsg] = useState('');

  const downloadOriginal = async () => {
    if (!target.originalRef) return;
    const fb = await runDownload(await source.requestAttachmentDownload(target.originalRef.id), target.originalRef.originalName);
    setDlMsg(fb.text);
    setTimeout(() => setDlMsg(''), 3000);
  };

  return (
    <div className="pb-docviewer">
      <div className="pb-docviewer__bar">
        <span className="ttl">{target.name}</span>
        {dlMsg && <span style={{ fontSize: 12, color: 'var(--pb-text-2)' }}>{dlMsg}</span>}
        {target.originalDownloadable && target.originalRef && (
          <button className="pb-btn pb-btn-secondary pb-btn-sm" onClick={downloadOriginal}>
            <IconDownload size={14} /> 下载原件
          </button>
        )}
        <button className="pb-btn pb-btn-ghost pb-btn-sm" style={{ width: 34, height: 34, padding: 0 }} onClick={onClose}>
          <IconClose size={16} />
        </button>
      </div>
      {children}
    </div>
  );
}
