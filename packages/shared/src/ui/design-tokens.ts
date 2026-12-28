/**
 * 统一设计 Token（来自四张用户参考图，为唯一 UI 基准）。
 * 所有 UI（renderer 管理端、readonly-ui 客户视图、reader、server 网页）必须引用本文件/对应 theme.css，
 * 不得各自另定颜色/字号/圆角/间距。
 * 说明：图中演示型号/金额/案例仅为视觉占位，最终以真实库数据渲染并带“演示数据/演示案例”属性。
 */

export const brand = {
  name: '智造产品书',
  slogan: '让工业产品更好地被看见',
} as const;

/** 色板（与 theme.css 中的 CSS 变量保持一致）。 */
export const colors = {
  // 导航 / 深色侧栏
  navy900: '#0A1D3D',
  navy800: '#0B1E3F',
  navy700: '#13294F',
  navy600: '#1C3A66',
  // 主色 / 主按钮
  blue: '#1D70FF',
  blueAlt: '#2563EB',
  blueHover: '#3D84FF',
  blueActive: '#155FE0',
  blueSoft: '#E8F1FF',
  // 背景 / 内容
  content: '#FFFFFF',
  workspace: '#F4F6FA',
  border: '#E3E8F0',
  borderStrong: '#CBD5E1',
  // 文字
  textPrimary: '#1A2233',
  textSecondary: '#5A6B85',
  textTertiary: '#8A97AC',
  textOnDark: '#FFFFFF',
  textOnDarkDim: '#A9B6CC',
  // 状态
  success: '#18A058',
  successSoft: '#E7F8EF',
  warning: '#F0A020',
  warningSoft: '#FDF3E2',
  danger: '#E5484D',
  dangerSoft: '#FDECEC',
  // 价格
  price: '#1D70FF',
} as const;

export const typography = {
  fontFamily: '"Microsoft YaHei", "PingFang SC", "Segoe UI", system-ui, sans-serif',
  fontSize: 14,
  h1: 22,
  h2: 18,
  h3: 16,
  body: 14,
  small: 13,
  caption: 12,
  // 价格大号
  priceLarge: 26,
  priceUnit: 14,
} as const;

export const radius = {
  sm: 6,
  md: 8,
  lg: 12,
  pill: 999,
} as const;

export const spacing = (n: number) => n * 4;

export const shadows = {
  card: '0 1px 3px rgba(16, 32, 62, 0.06), 0 4px 16px rgba(16, 32, 62, 0.06)',
  pop: '0 8px 28px rgba(16, 32, 62, 0.16)',
  toolbar: '0 2px 12px rgba(16, 32, 62, 0.12)',
} as const;

export const zIndex = {
  toolbar: 20,
  overlay: 40,
  popover: 60,
  modal: 100,
  toast: 120,
} as const;

/** 左侧导航菜单项（管理端）。 */
export const adminNavItems = [
  { key: 'products', label: '产品管理', icon: 'box' },
  { key: 'categories', label: '分类管理', icon: 'tree' },
  { key: 'projects', label: '非标项目', icon: 'project' },
  { key: 'company', label: '公司资料', icon: 'building' },
  { key: 'export', label: '导出与分享', icon: 'share' },
  { key: 'cloud', label: '云端产品书', icon: 'cloud' },
  { key: 'settings', label: '系统设置', icon: 'gear' },
  { key: 'changelog', label: '更新日志', icon: 'history' },
] as const;

/** 客户端顶部导航。 */
export const clientTopNav = [
  { key: 'products', label: '全部产品' },
  { key: 'projects', label: '非标项目' },
  { key: 'contact', label: '联系我们' },
] as const;

/** 三维浮动工具条按钮。 */
export const viewerToolbar = [
  { key: 'rotate', label: '旋转' },
  { key: 'pan', label: '平移' },
  { key: 'zoom', label: '缩放' },
  { divider: true },
  { key: 'standard', label: '标准视图' },
  { key: 'section', label: '剖切' },
  { key: 'measure', label: '测量' },
  { key: 'pivot', label: '固定原点' },
  { key: 'grid', label: '地面网格' },
  { key: 'shadow', label: '阴影' },
  { key: 'display', label: '显示' },
  { key: 'fullscreen', label: '全屏' },
] as const;
