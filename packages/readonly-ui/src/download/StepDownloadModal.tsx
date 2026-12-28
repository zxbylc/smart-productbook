import { useState } from 'react';
import type { PublicProduct } from '@productbook/shared';
import { useBook } from '../context';
import { runDownload } from './helpers';
import { formatSize } from '../lib/format';
import { IconFile, IconEye, IconEyeOff, IconLock, IconClose } from '../icons';

interface Props {
  product: PublicProduct;
  onClose: () => void;
}

/** 下载模型密码弹窗（严格按设计图2）：文件行 + 密码框（眼睛切换）+ 取消 / 验证并下载。 */
export function StepDownloadModal({ product, onClose }: Props) {
  const { source } = useBook();
  const model = product.model;
  const enc = model?.encryptedStepRef;
  const step = model?.stepRef;
  const fileName = enc?.originalName ?? step?.originalName ?? `${product.modelCode || product.name}.step`;
  const fileSize = enc?.originalSize ?? step?.size ?? 0;

  const [pwd, setPwd] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const outcome = await source.requestStepDownload(product.id, pwd);
      const fb = await runDownload(outcome, fileName);
      setMsg({ ok: fb.ok, text: fb.text });
      if (fb.ok && outcome.ok) setTimeout(onClose, 600);
    } catch (e) {
      setMsg({ ok: false, text: '下载失败：' + (e instanceof Error ? e.message : String(e)) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pb-modal-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pb-modal" style={{ minWidth: 420 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div className="pb-modal-title">下载模型</div>
          <button className="pb-btn pb-btn-ghost" style={{ height: 30, width: 30, padding: 0 }} onClick={onClose}>
            <IconClose size={15} />
          </button>
        </div>

        <div className="pb-file-row">
          <div className="ico">
            <IconFile size={20} />
          </div>
          <div>
            <div className="nm">{fileName}</div>
            <div className="sz">{formatSize(fileSize)}</div>
          </div>
        </div>

        <div className="pb-input-with-eye">
          <span style={{ position: 'absolute', left: 12, top: 11, color: 'var(--pb-text-3)' }}>
            <IconLock size={15} />
          </span>
          <input
            className="pb-input"
            style={{ paddingLeft: 34 }}
            type={show ? 'text' : 'password'}
            placeholder="请输入下载密码"
            value={pwd}
            autoFocus
            onChange={(e) => setPwd(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
          <button className="pb-eye" onClick={() => setShow((s) => !s)} type="button">
            {show ? <IconEye size={16} /> : <IconEyeOff size={16} />}
          </button>
        </div>

        {msg && msg.text && <div className={`pb-modal-msg ${msg.ok ? 'ok' : 'err'}`}>{msg.text}</div>}

        <div className="pb-modal-foot">
          <button className="pb-btn pb-btn-ghost" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button className="pb-btn pb-btn-primary" onClick={submit} disabled={busy}>
            {busy ? '验证中…' : '验证并下载'}
          </button>
        </div>
      </div>
    </div>
  );
}
