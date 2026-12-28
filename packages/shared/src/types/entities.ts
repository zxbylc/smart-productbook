/**
 * 16.1 核心实体（SQLite 行类型）。
 * 编辑请求携带 expectedRevision 做乐观锁；金额用最小货币单位整数；时间用 epoch 毫秒。
 */

import type {
  AssetKind,
  ConversionPhase,
  DownloadPolicy,
  PriceType,
  ProductStatus,
  ScopeType,
  ShareStatus,
} from './common';

export interface User {
  id: string;
  username: string;
  /** scrypt 哈希（hex），不在安装包写固定生产密码。 */
  passwordHash: string;
  passwordSalt: string;
  role: 'admin' | 'viewer';
  createdAt: number;
}

export interface Product {
  /** 旧快照兼容；数据库读取始终返回规范化的两类联系人。 */
  contacts?: import('../productContacts').ProductContacts;
  id: string;
  name: string;
  /** 型号，公司内默认唯一。 */
  modelCode: string;
  /** 产品编号，可空，与型号分开。 */
  productNo: string | null;
  /** 产品简介（纯文本或经清理的富文本）。 */
  intro: string;
  categoryId: string | null;
  tags: string[];
  /** 封面资产 id；优先管理员指定，其次三维截图。 */
  coverAssetId: string | null;
  /** 主展示模型版本（必须已成功转换）。 */
  mainModelVersionId: string | null;
  downloadPolicy: DownloadPolicy;
  /** STEP 密码下载的口令派生校验（离线包不存明文；本地库记录用于重新导出，仅管理员可见）。 */
  passwordHash: string | null;
  passwordSalt: string | null;
  /** 内部备注，永远不导出。 */
  internalNote: string;
  status: ProductStatus;
  /** 乐观锁修订号。 */
  revision: number;
  createdAt: number;
  updatedAt: number;
  createdBy: string;
}

export interface ModelVersion {
  id: string;
  productId: string;
  /** 版本号（递增）。 */
  version: number;
  sourceAssetId: string;
  glbAssetId: string | null;
  assemblyAssetId: string | null;
  reportAssetId: string | null;
  thumbnailAssetId: string | null;
  convertStatus: ConversionPhase;
  sourceSha256: string;
  /** 转换后的 JSON 快照（assembly tree/unit/bbox/stats 冗余存储，便于发布裁剪）。 */
  assemblyJson: string | null;
  unitSource: string | null;
  unitToMm: number | null;
  unitInferred: boolean;
  bboxJson: string | null;
  statsJson: string | null;
  engineName: string;
  engineVersion: string;
  error: string | null;
  isCurrent: boolean;
  createdAt: number;
  convertedAt: number | null;
}

export interface Asset {
  id: string;
  kind: AssetKind;
  originalName: string;
  ext: string;
  size: number;
  mime: string;
  sha256: string;
  /** 相对受控资源根目录的存储路径，禁止拼接用户输入造成穿越。 */
  storageRelPath: string;
  createdAt: number;
  createdBy: string;
}

export interface Category {
  id: string;
  parentId: string | null;
  name: string;
  sort: number;
  createdAt: number;
}

/** 分类参数模板定义。 */
export interface ParameterDefinition {
  id: string;
  /** 绑定分类；null 表示全局通用模板。 */
  categoryId: string | null;
  name: string;
  unit: string;
  type: 'number' | 'text' | 'select';
  group: string;
  sort: number;
  required: boolean;
  min: number | null;
  max: number | null;
  options: string[] | null;
}

export interface ProductParameter {
  id: string;
  productId: string;
  defId: string | null;
  name: string;
  valueText: string;
  unit: string;
  group: string;
  sort: number;
}

export interface PriceRevision {
  id: string;
  productId: string;
  revision: number;
  priceType: PriceType;
  /** 金额下限（最小货币单位）；固定/起始价用它；询价为 null。 */
  amountMinor: number | null;
  /** 区间上限（最小货币单位）；仅区间价使用，且 >= amountMinor。 */
  amountMaxMinor: number | null;
  currency: string;
  /** 计价单位，如 元/台、元/套。 */
  priceUnit: string;
  /** 含税(true)/未税(false)。 */
  taxInclusive: boolean;
  /** 适用配置说明。 */
  configDesc: string;
  validFrom: string | null;
  validTo: string | null;
  reason: string;
  changedBy: string;
  isCurrent: boolean;
  createdAt: number;
}

export interface ProjectCase {
  id: string;
  name: string;
  coverAssetId: string | null;
  industry: string;
  tags: string[];
  summary: string;
  customerRequirement: string;
  engineeringDifficulty: string;
  solution: string;
  deliveryContent: string;
  stage: string;
  /** 本地视频资产；在线视频地址单独字段。 */
  videoAssetId: string | null;
  onlineVideoUrl: string | null;
  /** 可选模型版本。 */
  modelVersionId: string | null;
  sort: number;
  publishStatus: ProductStatus;
  /** 演示案例统一标识。 */
  demoFlag: boolean;
  /** 公开范围开关。 */
  publicCustomerName: boolean;
  publicSitePhotos: boolean;
  publicDrawings: boolean;
  /** 内部成本/合同金额/完整通讯录/内部备注，永远不公开。 */
  internalNote: string;
  createdAt: number;
  updatedAt: number;
}

export interface CaseMedia {
  id: string;
  caseId: string;
  kind: 'image' | 'video' | 'public_file';
  assetId: string;
  /** 仅在线视频：原始 URL。 */
  onlineUrl: string | null;
  /** 在线地址视频在离线包中需联网。 */
  onlineOnly: boolean;
  title: string;
  sort: number;
  downloadable: boolean;
}

export interface CaseProductRelation {
  id: string;
  caseId: string;
  productId: string;
  sort: number;
}

export interface CompanyProfile {
  id: string;
  name: string;
  brandLogoAssetId: string | null;
  intro: string;
  serviceScope: string;
  capabilities: string;
  /** 资质图片资产 id 列表 JSON。 */
  qualificationAssetIds: string[];
  contactPhone: string;
  contactEmail: string;
  website: string;
  /** 公开字段白名单。 */
  publicFields: string[];
  updatedAt: number;
}

export interface Publication {
  id: string;
  scopeType: ScopeType;
  /** 范围引用（categoryId / productIds / 单个 productId）。 */
  scopeJson: string;
  optionsJson: string;
  title: string;
  version: number;
  /** 离线产物：自包含目录或 zip 的绝对路径；在线发布为上传记录。 */
  outputPath: string | null;
  outputZipPath: string | null;
  contentPbookPath: string | null;
  sizeBytes: number;
  /** manifest 整体内容哈希。 */
  contentHash: string | null;
  /** 签名（base64，Ed25519）。 */
  signature: string | null;
  publicKeyId: string | null;
  status: 'building' | 'success' | 'failed' | 'cancelled';
  /** 整本/单品标识。 */
  channel: 'offline' | 'online' | 'both';
  productCount: number;
  caseCount: number;
  createdBy: string;
  createdAt: number;
  finishedAt: number | null;
  error: string | null;
}

export interface PublicationItem {
  id: string;
  publicationId: string;
  kind: 'product' | 'case' | 'company';
  refId: string;
  /** 锁定的模型/价格/附件版本引用 JSON。 */
  versionRefJson: string;
  /** 该条目最终下载策略（权限计算结果）。 */
  finalPolicy: DownloadPolicy;
  /** 该项是否发生过放宽（需显式确认）。 */
  relaxed: boolean;
  includedAssetsJson: string;
}

export interface Share {
  id: string;
  /** 原始令牌只在创建时返回一次；库存哈希。 */
  tokenHash: string;
  publicationId: string;
  title: string;
  scopeType: ScopeType;
  accessPasswordHash: string | null;
  accessPasswordSalt: string | null;
  expiresAt: number | null;
  status: ShareStatus;
  visitCount: number;
  createdAt: number;
  updatedAt: number;
  revokedAt: number | null;
  createdBy: string;
}

export interface DownloadGrant {
  id: string;
  shareId: string;
  productId: string;
  modelVersionId: string;
  /** 短时授权，过期失效。 */
  grantedAt: number;
  expiresAt: number;
  used: boolean;
  constraintsJson: string;
}

export interface AuditLog {
  id: string;
  actor: string;
  action: string;
  objectType: string;
  objectId: string;
  beforeJson: string | null;
  afterJson: string | null;
  at: number;
  result: 'success' | 'denied' | 'failed';
}

export interface ConversionTask {
  id: string;
  productId: string | null;
  /** 'new' | 'replace' | 'batch' */
  mode: string;
  sourcePaths: string[];
  phase: ConversionPhase;
  message: string;
  attempts: number;
  cancelRequested: boolean;
  workerPid: number | null;
  logPath: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ExportTask {
  id: string;
  publicationId: string;
  phase: string;
  progress: number;
  message: string;
  cancelRequested: boolean;
  tempDir: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface BackupRecord {
  id: string;
  path: string;
  sizeBytes: number;
  sha256: string;
  dbVersion: number;
  createdAt: number;
  note: string;
}
