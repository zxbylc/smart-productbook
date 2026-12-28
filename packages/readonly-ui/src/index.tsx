/**
 * @productbook/readonly-ui —— 三端复用的只读产品书 React 界面。
 * 管理端“客户视图预览”、客户离线阅读器、在线浏览器三处使用同一组件，视觉与功能一致。
 * 用法：
 *   import { ReadOnlyProductBook } from '@productbook/readonly-ui';
 *   import '@productbook/readonly-ui/styles.css';
 *   <ReadOnlyProductBook source={yourContentSource} />
 */
import '../../shared/ui/theme.css';
import './readonly.css';

export { ReadOnlyProductBook } from './BookApp';
export type { ReadOnlyProductBookProps, BookRoute } from './BookApp';

export { ProductsPage } from './pages/ProductsPage';
export { ProductDetailPage } from './pages/ProductDetailPage';
export { ProjectsPage } from './pages/ProjectsPage';
export { CompanyPage } from './pages/CompanyPage';
export { ContactPage } from './pages/ContactPage';
export { TopNav } from './shell/TopNav';
export type { TopPageKey } from './shell/TopNav';
export { CategoryTree } from './shell/CategoryTree';

export { ProductStage } from './viewer/ProductStage';
export { buildAssemblyTree } from './lib/assembly';
export { PdfViewer } from './docs/PdfViewer';
export { DocxViewer } from './docs/DocxViewer';
export { ImageViewer } from './docs/ImageViewer';
export { DocOverlay } from './docs/DocOverlay';
export type { DocTarget } from './docs/DocOverlay';
export { StepDownloadModal } from './download/StepDownloadModal';

// 类型契约（便捷再导出）
export type {
  ContentSource, PublicationContent, DownloadOutcome, PublicProduct, PublicCase,
} from '@productbook/shared';
