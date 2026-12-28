/**
 * ReadOnlyViewer 三端复用三维只读组件的 props 与命令式句柄。
 * 管理员“客户视图预览”、离线阅读器、在线浏览器必须使用同一个组件，不得开发两套功能不一致的查看器。
 */

import type { Axis, Background, Box3, Projection, StandardView, Vec3 } from './common';
import type { AssemblyTree, ConversionStats } from './cad';

/** 避免给 shared 引入 React 依赖，使用与 React.CSSProperties 兼容的宽松类型。 */
export type StyleLike = Record<string, string | number | undefined>;

export interface MeasureResult {
  a: Vec3;
  b: Vec3;
  distance: number;
  unit: 'mm';
  /** 显示精度（小数位）。 */
  precision: number;
  /** 固定标注“参考测量”，不宣称制造/检测依据。 */
  note: '参考测量';
}

export interface ReadOnlyViewerProps {
  /** 获取 GLB 字节（由外壳实现：管理端 IPC / 离线协议 / 在线 HTTP）。 */
  getGlb: () => Promise<ArrayBuffer>;
  assembly: AssemblyTree;
  className?: string;
  style?: StyleLike;
  height?: number | string;
  background?: Background;
  initialView?: StandardView;
  showToolbar?: boolean;
  showTree?: boolean;
  /** 编辑器可停靠装配树；客户查看器仍默认浮层。 */
  treeLayout?: 'overlay' | 'docked';
  /** 鼠标+触控；移动端默认开启。 */
  enableTouch?: boolean;
  /** 切换产品时用该 key 强制重置场景。 */
  viewerKey?: string | number;
  /** 单零件模型隐藏爆炸按钮。 */
  explodeSupported?: boolean;
  onReady?: (stats: ConversionStats) => void;
  onError?: (message: string) => void;
  /** 点选装配树节点的回调（用于高亮联动）。 */
  onSelectNode?: (nodeId: string | null) => void;
  /**
   * 定图：管理员编辑工作台传入时，三维工具条会多出「定图」按钮，
   * 点击后用当前相机画面截图（1600×1200 PNG dataURL）回调；客户视图/阅读器不传则不显示。
   */
  onCaptureImage?: (dataUrl: string) => void | Promise<void>;
}

export interface ReadOnlyViewerHandle {
  fit(): void;
  setView(v: StandardView): void;
  setProjection(p: Projection): void;
  setBackground(b: Background): void;
  setFullscreen(on: boolean): void;
  showAll(): void;
  setNodeVisible(id: string, visible: boolean): void;
  isolate(id: string | null): void;
  setNodeOpacity(id: string, opacity: number): void;
  /** 剖切：仅改变当前显示，不修改源模型。 */
  setClip(axis: Axis, enabled: boolean, reverse: boolean, value?: number): void;
  startMeasure(): void;
  cancelMeasure(): void;
  getBBox(): Box3 | null;
  /** 展示性爆炸（0=复位，1=最大）；不宣称真实拆装顺序。 */
  setExplode(factor: number): void;
  resetExplode(): void;
  /** 截图（封面/缩略图），返回 dataURL。 */
  captureImage(width?: number, height?: number): Promise<string>;
  /** 释放 GPU 资源（切换产品时）。 */
  dispose(): void;
}
