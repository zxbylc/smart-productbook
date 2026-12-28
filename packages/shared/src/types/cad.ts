/**
 * CAD 转换契约：主进程与 worker 之间的消息协议、装配树、单位/包围盒、转换报告。
 * 所有几何长度统一换算为毫米（mm）并烘焙进 GLB 顶点坐标，避免 1000 倍缩放错误。
 */

import type { Box3, ConversionPhase, Vec3 } from './common';

/** STEP 长度单位。sourceToMm 为换算到毫米的系数。 */
export interface UnitInfo {
  /** 原始单位名称（如 MM、M、INCH）。 */
  source: string;
  /** 1 原始单位 = sourceToMm 毫米。 */
  sourceToMm: number;
  /** 目标显示单位，固定 mm。 */
  target: 'MM';
  /** 单位是否为推断（源文件缺失单位时），需要管理员确认。 */
  inferred: boolean;
  /** 管理员确认单位的记录（确认人/时间）。 */
  confirmedBy?: string;
  confirmedAt?: number;
}

export interface ConversionStats {
  /** 叶子零件数。 */
  partCount: number;
  meshCount: number;
  triangleCount: number;
  vertexCount: number;
  materialCount: number;
}

/** 装配树节点。transform 为 4x4 列主序（与 THREE.Matrix4.elements 一致），单位 mm。 */
export interface AssemblyNode {
  /** 稳定节点 id（在本模型内唯一）。 */
  id: string;
  /** XDE 中的名称；缺失时给出明确缺省名（如 零件_序号），不伪造。 */
  name: string;
  kind: 'assembly' | 'part';
  children: AssemblyNode[];
  /** 对应 GLB 场景图节点索引。 */
  gltfNodeIndex?: number;
  /** 含网格的节点索引（叶子零件）。 */
  meshNodeIndex?: number;
  /** 相对父节点的局部变换（4x4 列主序，mm）。根节点为单位阵。 */
  transform?: number[];
  /** 已有颜色（sRGB 0-1 的 rgb），无源颜色时缺省。 */
  color?: [number, number, number];
  /** XDE 持久标识，便于追溯。 */
  persistentId?: string;
  /** 实例是否重复引用（保留各自位置变换）。 */
  instanceOf?: string;
  visible: boolean;
}

export interface AssemblyTree {
  modelVersionId?: string;
  root: AssemblyNode;
  /** 节点 id -> 节点 的扁平索引。 */
  index: Record<string, AssemblyNode>;
  /** 节点 id -> GLB 节点索引。 */
  nodeIdToGltf: Record<string, number>;
}

export interface ExternalReference {
  name: string;
  status: 'found' | 'missing';
  path?: string;
}

/** 转换产物的完整元数据（convert.json）。 */
export interface ConversionReport {
  engineName: string;
  engineVersion: string;
  sourceFile: string;
  sourceBaseName: string;
  sourceSize: number;
  sourceSha256: string;
  unit: UnitInfo;
  bbox: Box3;
  stats: ConversionStats;
  /** 颜色数量。 */
  colorCount: number;
  externalReferences: ExternalReference[];
  /** 是否存在缺失外部引用；为 true 时阻止以“完整模型”发布。 */
  missingReferences: boolean;
  /** 无可见几何标记。 */
  hasNoVisibleGeometry: boolean;
  warnings: string[];
  errors: string[];
  /** 转换日志文本。 */
  log: string;
  params: {
    linearDeflection: number;
    angularDeflection: number;
    relative: boolean;
  };
  startedAt: number;
  finishedAt: number;
  durationMs: number;
  /** AP 版本（203/214/242 等，识别得到才填）。 */
  stepSchema?: string;
}

export interface ConversionProgress {
  taskId: string;
  phase: ConversionPhase;
  phaseLabel: string;
  message: string;
  /** 批量场景下已完成文件数 / 总数。 */
  finishedFiles?: number;
  totalFiles?: number;
  /** 阶段内的真实子进度（0..1），无法获得真实百分比时不填，只给阶段。 */
  stageFraction?: number;
}

/** 主进程 -> worker 的转换请求。 */
export interface ConvertRequest {
  taskId: string;
  /** 源 STEP 绝对路径（Node 侧可读）。 */
  sourcePath: string;
  /** 产物输出目录（glb / assembly.json / convert.json / thumb 占位）。 */
  workDir: string;
  linearDeflection?: number;
  angularDeflection?: number;
  /** 相对偏转（BRepMesh relative）。 */
  relative?: boolean;
  timeoutMs?: number;
  productId?: string;
  modelVersionId?: string;
}

export interface ConvertResult {
  ok: boolean;
  taskId: string;
  glbPath?: string;
  assemblyPath?: string;
  reportPath?: string;
  /** 缩略图由主进程的离屏 Electron 渲染生成；worker 不做光栅化。 */
  report?: ConversionReport;
  error?: string;
  errorCode?: string;
}

/** worker 输入消息。 */
export type WorkerInbound =
  | { type: 'convert'; req: ConvertRequest }
  | { type: 'cancel'; taskId: string }
  | { type: 'shutdown' };

/** worker 输出消息。 */
export type WorkerOutbound =
  | { type: 'ready'; engineVersion: string }
  | { type: 'progress'; p: ConversionProgress }
  | { type: 'log'; taskId: string; line: string }
  | { type: 'done'; r: ConvertResult };

/** 转换库对外 API（由 cad 包实现，主进程调用）。 */
export interface CadConverter {
  convert(req: ConvertRequest, onProgress?: (p: ConversionProgress) => void, signal?: AbortSignal): Promise<ConvertResult>;
  dispose(): Promise<void>;
}

/** 单位换算常用系数（到 mm）。 */
export const UNIT_TO_MM: Record<string, number> = {
  MM: 1,
  M: 1000,
  CM: 10,
  INCH: 25.4,
  IN: 25.4,
  FOOT: 304.8,
  FT: 304.8,
  MIL: 0.0254,
  MICROMETER: 0.001,
  UM: 0.001,
  YARD: 914.4,
};

export const DEFAULT_MESH_PARAMS = {
  linearDeflection: 0.1,
  angularDeflection: 0.5,
  relative: true,
};
