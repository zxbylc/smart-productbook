import { useContext, useEffect, useState } from 'react';
import type { PublicAssetRef } from '@productbook/shared';
import { BookContext } from '../context';

/**
 * 把 PublicAssetRef 解析成可用于 <img>/<iframe>/Blob 的 URL。
 * 优先用 ContentSource.getFileUrl（在线/离线协议）；否则 getFile 取字节后造 ObjectURL（预览端）。
 * 组件内绝不直接访问文件系统/网络，只通过 ContentSource。
 */
export function useAssetUrl(ref: PublicAssetRef | null | undefined): string | null {
  const ctx = useContext(BookContext);
  const source = ctx?.source ?? null;
  const [url, setUrl] = useState<string | null>(null);
  const path = ref?.path ?? null;

  useEffect(() => {
    let revoked = false;
    let objUrl: string | null = null;
    setUrl(null);
    if (!ref || !path || !source) return;

    (async () => {
      try {
        if (source.getFileUrl) {
          const u = await source.getFileUrl(path);
          if (!revoked) setUrl(u);
          return;
        }
        const buf = await source.getFile(path);
        const blob = new Blob([buf], { type: ref.mime || 'application/octet-stream' });
        objUrl = URL.createObjectURL(blob);
        if (!revoked) setUrl(objUrl);
      } catch {
        if (!revoked) setUrl(null);
      }
    })();

    return () => {
      revoked = true;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, path, source]);

  return url;
}
