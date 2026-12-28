import { useContext, type ReactNode } from 'react';
import { clientTopNav, brand } from '@productbook/shared';
import { IconLock, IconEdit } from '../icons';
import logoBookWhite from '../assets/brand/logo-book.svg';
import { BookContext } from '../context';
import { useAssetUrl } from '../lib/asset';

export type TopPageKey = 'products' | 'projects' | 'contact';

interface Props {
  active: TopPageKey;
  onNavigate: (key: TopPageKey) => void;
  /** 右上角胶囊文案：客户只读为“只读产品书”，管理端编辑模式可传“编辑模式”。 */
  pillLabel?: string;
  /** 右侧操作区（管理端编辑模式用：返回/预览链接/保存等）。 */
  actions?: ReactNode;
  /**
   * 品牌显示模式：
   * - customer（默认）：客户产品书，显示客户公司 Logo 与公司名称，不显示“智造产品书”品牌；
   * - admin：管理端（桌面版编辑页），默认使用“智造产品书”品牌；可用 brandOverride 覆盖为客户品牌。
   */
  variant?: 'customer' | 'admin';
  /** 显式覆盖品牌（管理端编辑页用：客户 Logo + 客户公司名称）。 */
  brandOverride?: {
    logoSrc?: string | null;
    name?: string | null;
    slogan?: string | null;
  };
}

/** 深色顶部导航：Logo + 品牌 + 菜单（选中下划线）+ 右侧只读/编辑胶囊。三端一致。 */
export function TopNav({ active, onNavigate, pillLabel = '只读产品书', actions, variant = 'customer', brandOverride }: Props) {
  const ctx = useContext(BookContext);
  const company = ctx?.content?.company ?? null;
  const companyLogo = useAssetUrl(company?.logoRef ?? null);
  // 客户产品书使用客户自己的品牌；管理端默认使用“智造产品书”，可被 brandOverride 覆盖为客户品牌。
  const whiteLabel = variant === 'customer' && !!company;
  const override = brandOverride && (brandOverride.logoSrc || brandOverride.name) ? brandOverride : null;
  const logoSrc = override?.logoSrc || (whiteLabel ? (companyLogo || logoBookWhite) : logoBookWhite);
  const title = override?.name || (whiteLabel ? company.name : brand.name);
  const slogan = override ? (override.slogan ?? '') : (whiteLabel ? '' : brand.slogan);
  const isCompanyBrand = !!override || whiteLabel;
  return (
    <div className="pb-topbar-inner">
      <div className={'pb-brand-row' + (isCompanyBrand ? ' is-company-brand' : '')}>
        <img src={logoSrc} alt={title} />
        <div>
          <div className="name">{title}</div>
          {slogan ? <div className="slogan">{slogan}</div> : null}
        </div>
      </div>
      <nav className="pb-top-menu">
        {clientTopNav.map((item) => (
          <button
            key={item.key}
            className={active === item.key ? 'active' : ''}
            onClick={() => onNavigate(item.key as TopPageKey)}
          >
            {item.label}
          </button>
        ))}
      </nav>
      {actions && <div className="pb-top-actions">{actions}</div>}
      <span className="pb-lock-pill">
        {pillLabel === '只读产品书' ? <IconLock size={14} /> : <IconEdit size={14} />}
        {pillLabel}
      </span>
    </div>
  );
}
