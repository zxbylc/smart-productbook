/**
 * 发布快照（对外只读内容）、.pbook manifest、加密文件头与三端 ContentSource 协议。
 * 只读输出只序列化选中的公开字段；内部备注/成本/账号/哈希/绝对路径绝不进入。
 */

import type {
  Axis,
  Background,
  Box3,
  DownloadPolicy,
  Projection,
  ScopeType,
  StandardView,
} from './common';
import type { AssemblyNode, ConversionStats, UnitInfo } from './cad';

/** 对客户可见的资产引用。path 是相对 content 根的路径，通过受控协议/接口读取。 */
export interface PublicAssetRef {
  id: string;
  kind: 'glb' | 'document' | 'poster' | 'image' | 'video' | 'cover' | 'step' | 'other';
  originalName: string;
  size: number;
  mime: string;
  sha256: string;
  /** content 包内相对路径；禁止下载的 STEP 不出现任何条目。 */
  path: string | null;
  /** 客户是否可下载原件（说明书/海报开关与 STEP 策略独立）。 */
  downloadable: boolean;
}

export interface PublicParameter {
  name: string;
  value: string;
  unit: string;
  group: string;
  sort: number;
}

export interface PublicPrice {
  type: 'fixed' | 'starting' | 'range' | 'inquiry';
  /** 固定/起始/区间下限（最小货币单位）；询价为 null。 */
  amountMinor: number | null;
  /** 区间上限。 */
  amountMaxMinor: number | null;
  currency: string;
  priceUnit: string;
  taxInclusive: boolean;
  configDesc: string;
  validFrom: string | null;
  validTo: string | null;
}

export interface PublicModel {
  modelVersionId: string;
  version: number;
  glbRef: PublicAssetRef;
  assembly: { root: AssemblyNode; nodeIdToGltf: Record<string, number> };
  unit: UnitInfo;
  bbox: Box3;
  stats: ConversionStats;
  explodeSupported: boolean;
  /** 是否提供 STEP 原件（按最终策略；forbidden 时为 false 且无任何源件）。 */
  hasStep: boolean;
  stepRef?: PublicAssetRef;
  /** 密文源件引用（密码下载），无密钥，需客户输入正确密码解密。 */
  encryptedStepRef?: {
    id: string;
    headerPath: string;
    cipherPath: string;
    originalName: string;
    originalSize: number;
    originalSha256: string;
  };
}

export interface PublicDocument {
  id: string;
  name: string;
  lang: string;
  version: string;
  kind: 'pdf' | 'docx';
  previewRef: PublicAssetRef;
  originalRef: PublicAssetRef | null;
  originalDownloadable: boolean;
  sort: number;
}

export interface PublicPoster {
  id: string;
  kind: 'image' | 'pdf';
  previewRef: PublicAssetRef;
  originalName: string;
  sort: number;
  downloadable: boolean;
}

export interface PublicProduct {
  contacts?: import('../productContacts').PublicProductContacts;
  id: string;
  name: string;
  modelCode: string;
  productNo: string | null;
  intro: string;
  categoryId: string | null;
  breadcrumb: string[];
  tags: string[];
  coverRef: PublicAssetRef | null;
  model: PublicModel | null;
  parameters: PublicParameter[];
  documents: PublicDocument[];
  posters: PublicPoster[];
  /** 价格；未录入为 null（显示“暂无价格/询价”，不显示 0 元）。 */
  price: PublicPrice | null;
  /** 仅选入的关联案例 id。 */
  relatedCaseIds: string[];
  /** 最终下载策略（已按发布范围计算）。 */
  downloadPolicy: DownloadPolicy;
  version: number;
  revision: number;
  demoFlag: boolean;
}

export interface PublicCategory {
  id: string;
  parentId: string | null;
  name: string;
  sort: number;
}

export interface PublicCaseMedia {
  id: string;
  kind: 'image' | 'video' | 'public_file';
  ref: PublicAssetRef | null;
  onlineUrl: string | null;
  onlineOnly: boolean;
  title: string;
  downloadable: boolean;
}

export interface PublicCase {
  id: string;
  name: string;
  coverRef: PublicAssetRef | null;
  industry: string;
  tags: string[];
  summary: string;
  requirement: string;
  difficulty: string;
  solution: string;
  delivery: string;
  stage: string;
  media: PublicCaseMedia[];
  relatedProductIds: string[];
  demoFlag: boolean;
}

export interface PublicCompany {
  name: string;
  logoRef: PublicAssetRef | null;
  intro: string;
  serviceScope: string;
  capabilities: string;
  qualifications: { name: string; imageRef: PublicAssetRef }[];
  contact: { phone: string; email: string; website: string };
}

export interface PublicationOptions {
  includeCompany: boolean;
  includeCases: boolean;
  includePrice: boolean;
  includeDocuments: boolean;
  includePosters: boolean;
  /** 说明书原件默认下载开关。 */
  documentDownloadDefault: boolean;
  posterDownloadDefault: boolean;
  /** 可见参数分组，null 表示全部。 */
  parameterGroups: string[] | null;
  /** 统一下载策略覆盖。 */
  policyOverride: 'keep' | 'forbidden' | 'password' | 'direct';
  /** 统一密码下载的口令（仅打包时使用，不写入内容；密码模式才需要）。 */
  unifiedPasswordSet: boolean;
}

/** 只读内容根（data.json）。 */
export interface PublicationContent {
  schemaVersion: number;
  viewerMinVersion: string;
  publicationId: string;
  scope: ScopeType;
  title: string;
  createdAt: number;
  version: number;
  options: PublicationOptions;
  company: PublicCompany | null;
  categories: PublicCategory[];
  rootCategoryIds: string[];
  products: PublicProduct[];
  cases: PublicCase[];
  demoFlag: boolean;
}

/** manifest 中的文件清单条目。 */
export interface ManifestEntry {
  path: string;
  size: number;
  sha256: string;
  encrypted?: boolean;
}

/** 加密文件头（AES-256-GCM + scrypt），与密文一同记录但绝不包含口令或可直接解密的固定密钥。 */
export interface EncryptedFileHeader {
  alg: 'AES-256-GCM';
  kdf: 'scrypt';
  salt: string; // hex
  nonce: string; // hex（每文件唯一随机）
  tag: string; // hex（认证标签）
  kdfParams: { N: number; r: number; p: number; maxmem: number };
  cipherPath: string;
  originalName: string;
  originalSize: number;
  originalSha256: string;
}

/** content.pbook 根目录的 manifest.json。 */
export interface ContentManifest {
  schemaVersion: number;
  viewerMinVersion: string;
  publicationId: string;
  scope: ScopeType;
  title: string;
  createdAt: number;
  version: number;
  /** 对 data.json 规范化字节的哈希（SHA-256，hex）。 */
  dataHash: string;
  /** 文件清单（相对 content 根，含 data.json）。 */
  files: ManifestEntry[];
  signAlg: 'Ed25519';
  publicKeyId: string;
  /** 对（dataHash + 排序后 files 列表）的 Ed25519 签名（base64）。公钥不在包内。 */
  signature: string | null;
}

/** 阅读器验签结果。 */
export type VerifyResult =
  | { ok: true; publicKeyId: string }
  | { ok: false; reason: 'missing_signature' | 'bad_signature' | 'tampered' | 'version_mismatch' | 'hash_mismatch'; message: string; changed?: string[] };

/** 三端只读界面取数协议（管理端预览/离线阅读器/在线浏览器各自实现）。 */
export interface ContentSource {
  mode: 'admin-preview' | 'offline' | 'online';
  getContent(): Promise<PublicationContent>;
  /** 读取预览/展示类文件字节（glb、pdf、docx、图片、视频；绝不返回明文 STEP）。 */
  getFile(relPath: string): Promise<ArrayBuffer>;
  /** 可选：返回可直接用于 src 的 URL（在线/离线协议）。 */
  getFileUrl?(relPath: string): Promise<string>;
  /** STEP 原件下载（按最终策略；密码模式传入口令；在线由服务端鉴权）。 */
  requestStepDownload(productId: string, password?: string): Promise<DownloadOutcome>;
  /** 说明书/海报原件下载（独立开关）。 */
  requestAttachmentDownload(refId: string): Promise<DownloadOutcome>;
}

export type DownloadOutcome =
  | {
      ok: true;
      filename: string;
      size: number;
      sha256: string;
      saveAs: (suggestedName?: string) => Promise<{ savedPath: string } | { cancelled: true }>;
    }
  | {
      ok: false;
      reason:
        | 'wrong_password'
        | 'forbidden'
        | 'expired'
        | 'revoked'
        | 'not_found'
        | 'cancelled'
        | 'io_error'
        | 'rate_limited';
      message: string;
      remainingAttempts?: number;
    };

export interface ViewerPreferences {
  background: Background;
  projection: Projection;
  initialView: StandardView;
  clipAxis: Axis | null;
  clipReverse: boolean;
}
