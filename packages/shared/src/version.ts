/**
 * 全局版本常量。内容包 schema 与阅读器最低版本是离线/在线兼容性的判定依据。
 */

/** 内容包（data.json / manifest）结构版本，发生不兼容变更时 +1。 */
export const SCHEMA_VERSION = 1;

/** 阅读器最低兼容版本，低于该版本的阅读器打开新内容包时提示升级。 */
export const VIEWER_MIN_VERSION = '1.0.0';

/** 应用（管理端/阅读器）版本。 */
export const APP_VERSION = '1.4.1';

/** CAD 转换缓存失效因子之一（与源文件哈希、转换参数共同判定）。 */
export const CAD_ENGINE_NAME = 'opencascade.js';

/** 长度/数量等校验上限默认值（可由配置覆盖）。 */
export const LIMITS = {
  /** 单 STEP 建议大小（字节），200MB。 */
  DEFAULT_STEP_SOFT_LIMIT: 200 * 1024 * 1024,
  /** 默认转换超时（毫秒）。 */
  DEFAULT_CONVERT_TIMEOUT_MS: 10 * 60 * 1000,
  /** 默认转换并发。 */
  DEFAULT_CONVERT_CONCURRENCY: 2,
  /** 分类最大层级。 */
  MAX_CATEGORY_DEPTH: 5,
  /** 在线下载授权短时有效期（秒）。 */
  DOWNLOAD_GRANT_TTL_SEC: 120,
  /** 在线访问密码错误锁定阈值。 */
  MAX_PASSWORD_ATTEMPTS: 5,
  /** 密码尝试窗口（毫秒）。 */
  PASSWORD_WINDOW_MS: 5 * 60 * 1000,
} as const;
