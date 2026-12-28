/**
 * PublicModel.assembly 只带 { root, nodeIdToGltf }；viewer 需要完整 AssemblyTree（含扁平 index）。
 * 本包在此适配补齐 index（缺口已在开发记录中列出），不复制任何三维引擎逻辑。
 */
import type { AssemblyNode, AssemblyTree, PublicModel } from '@productbook/shared';

export function buildAssemblyTree(model: PublicModel): AssemblyTree {
  const index: Record<string, AssemblyNode> = {};
  const walk = (n: AssemblyNode) => {
    index[n.id] = n;
    for (const c of n.children) walk(c);
  };
  walk(model.assembly.root);
  return {
    modelVersionId: model.modelVersionId,
    root: model.assembly.root,
    index,
    nodeIdToGltf: model.assembly.nodeIdToGltf,
  };
}
