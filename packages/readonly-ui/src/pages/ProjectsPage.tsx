import { useMemo, useState } from 'react';
import type { PublicCase } from '@productbook/shared';
import { useBook } from '../context';
import { useAssetUrl } from '../lib/asset';
import { runDownload } from '../download/helpers';
import {
  IconLayout, IconScale, IconFactory, IconSearch, IconGear, IconTraffic, IconCamera, IconRobot,
  IconUser, IconShield, IconFile, IconArrowRight, IconHeadset,
} from '../icons';

const INDUSTRY_ORDER = ['电力运维', '智能制造', '装配检测'];
const CAPABILITY_ORDER = ['机械设计', 'PLC控制', '视觉检测', '机器人集成'];
const CAT_ICON: Record<string, (p: { size?: number }) => JSX.Element> = {
  电力运维: IconScale, 智能制造: IconFactory, 装配检测: IconSearch,
  机械设计: IconGear, PLC控制: IconTraffic, 视觉检测: IconCamera, 机器人集成: IconRobot,
};

function Cover({ cover, alt }: { cover: PublicCase['coverRef']; alt: string }) {
  const url = useAssetUrl(cover);
  if (!url) return <div style={{ height: '100%', display: 'grid', placeItems: 'center', color: 'var(--pb-text-3)' }}>{alt}</div>;
  return <img src={url} alt={alt} />;
}

interface Props {
  initialCaseId?: string | null;
  onOpenProduct: (id: string) => void;
  onContact: () => void;
}

/** 非标项目展示（设计图3）：左筛选 + 案例网格 + 右侧详情 + 页脚演示声明。 */
export function ProjectsPage({ initialCaseId, onOpenProduct, onContact }: Props) {
  const { content, source } = useBook();
  const cases = content.cases;

  const [industry, setIndustry] = useState<string | null>(null);
  const [capability, setCapability] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(initialCaseId ?? cases[0]?.id ?? null);
  const [galleryIdx, setGalleryIdx] = useState(0);
  const [dlMsg, setDlMsg] = useState('');

  const industries = useMemo(() => {
    const set = new Set(cases.map((c) => c.industry));
    return [...INDUSTRY_ORDER.filter((i) => set.has(i)), ...[...set].filter((i) => !INDUSTRY_ORDER.includes(i))];
  }, [cases]);

  const filtered = useMemo(
    () =>
      cases.filter(
        (c) =>
          (industry == null || c.industry === industry) &&
          (capability == null || c.tags.includes(capability)),
      ),
    [cases, industry, capability],
  );

  const selected = cases.find((c) => c.id === selectedId) ?? null;
  const images = selected?.media.filter((m) => m.kind === 'image' && m.ref) ?? [];
  const relatedProducts = selected
    ? selected.relatedProductIds.map((id) => content.products.find((p) => p.id === id)).filter(Boolean)
    : [];

  const openProjectFiles = async () => {
    if (!selected) return;
    const files = selected.media.filter((m) => m.downloadable && m.ref);
    if (files.length === 0) {
      setDlMsg('该案例暂无可下载的项目资料');
      setTimeout(() => setDlMsg(''), 3000);
      return;
    }
    const fb = await runDownload(await source.requestAttachmentDownload(files[0].ref!.id!), files[0].ref!.originalName);
    setDlMsg(fb.text);
    setTimeout(() => setDlMsg(''), 3000);
  };

  const filterItem = (active: boolean, label: string, icon: (p: { size?: number }) => JSX.Element, onClick: () => void) => {
    const Icon = icon;
    return (
      <button className={`pb-filter-item ${active ? 'active' : ''}`} onClick={onClick}>
        <Icon size={16} />
        {label}
      </button>
    );
  };

  return (
    <div className="pb-proj">
      {/* 左筛选 + 中网格 + 右详情；页脚声明单独占一行，避免被 flex 排成右侧空列 */}
      <div className="pb-proj__main">
      {/* 左：筛选 */}
      <aside className="pb-proj__filter">
        <div className="pb-filter-group">按行业筛选</div>
        {filterItem(industry == null, '全部行业', IconLayout, () => setIndustry(null))}
        {industries.map((i) => filterItem(industry === i, i, CAT_ICON[i] ?? IconFactory, () => setIndustry(i)))}

        <div className="pb-filter-group" style={{ marginTop: 14 }}>按能力筛选</div>
        {filterItem(capability == null, '全部能力', IconLayout, () => setCapability(null))}
        {CAPABILITY_ORDER.map((c) => filterItem(capability === c, c, CAT_ICON[c] ?? IconGear, () => setCapability(c)))}
      </aside>

      {/* 中：标题 + 案例网格 */}
      <div className="pb-proj__list">
        <h1>非标项目展示</h1>
        <div className="sub">从结构设计到整机交付的工程实践</div>

        {filtered.length === 0 ? (
          <div className="pb-empty">
            <div className="ico">📁</div>
            <div>没有匹配的项目</div>
          </div>
        ) : (
          <div className="pb-case-grid">
            {filtered.map((c) => (
              <div
                className={`pb-case-card ${selectedId === c.id ? 'selected' : ''}`}
                key={c.id}
                onClick={() => { setSelectedId(c.id); setGalleryIdx(0); }}
              >
                <div className="pb-case-card__cover">
                  <Cover cover={c.coverRef} alt={c.name} />
                </div>
                <div className="pb-case-card__body">
                  <h3>{c.name}</h3>
                  <div className="pb-case-tags">
                    <span className="pb-tag pb-tag-gray">{c.industry}</span>
                    {c.tags.slice(0, 2).map((t) => (
                      <span className="pb-tag pb-tag-gray" key={t}>{t}</span>
                    ))}
                  </div>
                  <button className="pb-btn pb-btn-primary pb-btn-sm" onClick={(e) => { e.stopPropagation(); setSelectedId(c.id); setGalleryIdx(0); }}>
                    查看项目 <IconArrowRight size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 右：详情 */}
      {selected && (
        <aside className="pb-proj__detail">
          <button className="pb-case-back" onClick={() => setSelectedId(null)}>← 返回项目列表</button>
          {selected.demoFlag && <span className="pb-badge-demo">演示案例</span>}
          <h2 style={{ margin: '8px 0 6px', fontSize: 19 }}>{selected.name}</h2>
          <div className="pb-case-tags">
            <span className="pb-tag pb-tag-gray">{selected.industry}</span>
            {selected.tags.map((t) => (
              <span className="pb-tag pb-tag-gray" key={t}>{t}</span>
            ))}
          </div>

          {images.length > 0 && (
            <div className="pb-gallery">
              <GalleryMain mediaRef={images[galleryIdx]?.ref ?? null} title={images[galleryIdx]?.title ?? selected.name} />
              {images.length > 1 && (
                <div className="pb-gallery__thumbs">
                  {images.slice(0, 4).map((m, i) => (
                    <button key={m.id} className={i === galleryIdx ? 'on' : ''} onClick={() => setGalleryIdx(i)}>
                      <GalleryThumb mediaRef={m.ref} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="pb-case-section">
            <span className="ico"><IconUser size={18} /></span>
            <div>
              <h4>客户需求</h4>
              <p>{selected.requirement}</p>
            </div>
          </div>
          <div className="pb-case-section">
            <span className="ico"><IconShield size={18} /></span>
            <div>
              <h4>解决方案</h4>
              <p>{selected.solution}</p>
            </div>
          </div>
          <div className="pb-case-section">
            <span className="ico"><IconFile size={18} /></span>
            <div>
              <h4>交付内容</h4>
              <p>{selected.delivery}</p>
            </div>
          </div>

          {relatedProducts.length > 0 && (
            <>
              <div className="pb-param-group" style={{ marginTop: 18 }}>关联产品</div>
              {relatedProducts.map((p) => p && (
                <div className="pb-rel-prod" key={p.id} onClick={() => onOpenProduct(p.id)}>
                  <RelThumb cover={p.coverRef} />
                  <div style={{ flex: 1 }}>
                    <div className="nm">{p.name}</div>
                    <div className="ds">{p.intro || p.modelCode}</div>
                    <div className="lk">查看详情 →</div>
                  </div>
                </div>
              ))}
            </>
          )}

          {dlMsg && <div className="pb-modal-msg err">{dlMsg}</div>}

          <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
            <button className="pb-btn pb-btn-primary" style={{ flex: 1 }} onClick={openProjectFiles}>
              <IconFile size={16} /> 查看项目资料
            </button>
            <button className="pb-btn pb-btn-secondary" style={{ flex: 1 }} onClick={onContact}>
              <IconHeadset size={16} /> 联系工程师
            </button>
          </div>
        </aside>
      )}

      </div>

      <div className="pb-footer-note">案例与图片均为演示，正式发布使用真实授权资料。</div>
    </div>
  );
}

function GalleryMain({ mediaRef, title }: { mediaRef: PublicCaseMediaRef; title: string }) {
  const url = useAssetUrl(mediaRef);
  return (
    <div className="pb-gallery__main">
      {url ? <img src={url} alt={title} /> : <div style={{ height: '100%', display: 'grid', placeItems: 'center', color: 'var(--pb-text-3)' }}>暂无图片</div>}
    </div>
  );
}
function GalleryThumb({ mediaRef }: { mediaRef: PublicCaseMediaRef }) {
  const url = useAssetUrl(mediaRef);
  if (!url) return <div style={{ height: '100%', background: 'var(--pb-border)' }} />;
  return <img src={url} alt="" />;
}
function RelThumb({ cover }: { cover: PublicCase['coverRef'] }) {
  const url = useAssetUrl(cover);
  if (!url) return <div style={{ width: 56, height: 44, borderRadius: 6, background: 'var(--pb-workspace)' }} />;
  return <img src={url} alt="" />;
}
type PublicCaseMediaRef = import('@productbook/shared').PublicAssetRef | null;
