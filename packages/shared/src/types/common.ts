/**
 * 跨端通用枚举与错误码。所有枚举均使用字符串字面量，保证 JSON 序列化稳定。
 */

/** 三种 STEP 下载策略。 */
export type DownloadPolicy = 'forbidden' | 'password' | 'direct';

/** 导出/分享时的统一权限选择；'keep' 表示沿用各产品自身策略。 */
export type PolicyOverride = 'keep' | 'forbidden' | 'password' | 'direct';

/** 价格类型：固定价 / 起始价 / 区间价 / 询价。 */
export type PriceType = 'fixed' | 'starting' | 'range' | 'inquiry';

/** 产品生命周期状态。 */
export type ProductStatus = 'draft' | 'review' | 'published' | 'archived';

/** 分享状态。 */
export type ShareStatus = 'active' | 'revoked' | 'expired';

/** 发布范围。 */
export type ScopeType = 'whole' | 'category' | 'selection' | 'single';

/** 资产类型。 */
export type AssetKind =
  | 'step_source'
  | 'glb'
  | 'assembly'
  | 'thumbnail'
  | 'document'
  | 'poster'
  | 'cover'
  | 'image'
  | 'video'
  | 'project_file'
  | 'other';

/** 转换任务阶段/状态。 */
export type ConversionPhase =
  | 'queued'
  | 'checking'
  | 'converting'
  | 'preview'
  | 'success'
  | 'failed'
  | 'cancelled';

/** 导出任务阶段。 */
export type ExportPhase =
  | 'queued'
  | 'collecting'
  | 'snapshot'
  | 'packing'
  | 'encrypting'
  | 'signing'
  | 'finishing'
  | 'success'
  | 'failed'
  | 'cancelled';

/** 统一错误码（16.2 节要求覆盖常见错误）。 */
export type ErrorCode =
  | 'PERMISSION_DENIED'
  | 'FORBIDDEN'
  | 'UNAUTHORIZED'
  | 'ACCOUNT_SERVICE_UNAVAILABLE'
  | 'VERSION_CONFLICT'
  | 'UNSUPPORTED_FILE'
  | 'CONVERSION_FAILED'
  | 'RESOURCE_MISSING'
  | 'WRONG_PASSWORD'
  | 'LINK_EXPIRED'
  | 'LINK_REVOKED'
  | 'RATE_LIMITED'
  | 'EXTERNAL_REFS_MISSING'
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'DISK_FULL'
  | 'CANCELLED'
  | 'IO_ERROR'
  | 'SERVER_OFFLINE'
  | 'BAD_REQUEST';

/** 统一成功/失败结果包装。 */
export interface ApiResult<T> {
  ok: boolean;
  data?: T;
  error?: {
    code: ErrorCode;
    message: string;
    /** 行级错误（导入场景），不暴露服务器绝对路径/堆栈。 */
    details?: Array<{ row?: number; field?: string; message: string }>;
  };
}

/** 分页查询。 */
export interface PageQuery {
  page: number;
  pageSize: number;
  keyword?: string;
  categoryId?: string | null;
  tags?: string[];
  modelStatus?: ConversionPhase | null;
  publishStatus?: ProductStatus | null;
  downloadPolicy?: DownloadPolicy | null;
  sort?: string;
}

export interface PageResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** 三维向量（毫米）。 */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Box3 {
  min: Vec3;
  max: Vec3;
  size: Vec3;
}

export type StandardView = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'iso';
export type Projection = 'perspective' | 'orthographic';
export type Background = 'light' | 'dark' | 'gradient';
export type Axis = 'x' | 'y' | 'z';
