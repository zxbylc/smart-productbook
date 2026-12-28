import { ReadOnlyViewer } from '@productbook/viewer';
import type { PublicModel } from '@productbook/shared';
import { useBook } from '../context';
import { buildAssemblyTree } from '../lib/assembly';

interface Props {
  model: PublicModel | null;
  productId: string;
  height?: number | string;
}

/**
 * 中央大三维：直接挂载 @productbook/viewer 的 ReadOnlyViewer（三端同一组件）。
 * - getGlb 由 ContentSource.getFile(glbRef.path) 提供（管理端 IPC / 离线协议 / 在线 HTTP）。
 * - PublicModel.assembly 缺扁平 index，这里在本包内补齐（见 lib/assembly.ts）。
 * - viewerKey=productId 切换产品时强制重建场景。
 */
export function ProductStage({ model, productId, height = '100%' }: Props) {
  const { source } = useBook();

  if (!model || !model.glbRef.path) {
    return (
      <div className="pb-viewer" style={{ height: '100%', minHeight: 320 }}>
        <div className="pb-state-mask">
          <div className="pb-state-card">
            <div className="pb-empty-ico">∅</div>
            <div>该产品暂无三维模型</div>
          </div>
        </div>
      </div>
    );
  }

  const glbPath = model.glbRef.path;
  const assembly = buildAssemblyTree(model);

  return (
    <ReadOnlyViewer
      getGlb={() => source.getFile(glbPath)}
      assembly={assembly}
      viewerKey={productId}
      height={height}
      enableTouch
      explodeSupported={model.explodeSupported}
      showToolbar
      showTree
      initialView="iso"
    />
  );
}
