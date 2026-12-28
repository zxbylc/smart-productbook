import { useMemo, useState } from 'react';
import type { PublicCase, PublicProduct } from '@productbook/shared';
import { useBook } from '../context';
import { formatPrice } from '../lib/format';
import { useAssetUrl } from '../lib/asset';
import { runDownload } from '../download/helpers';
import { StepDownloadModal } from '../download/StepDownloadModal';
import { DocOverlay, type DocTarget } from '../docs/DocOverlay';
import { PdfViewer } from '../docs/PdfViewer';
import { DocxViewer } from '../docs/DocxViewer';
import { ImageViewer } from '../docs/ImageViewer';
import { ProductStage } from '../viewer/ProductStage';
import { IconBook, IconImage, IconLock, IconFile } from '../icons';

type TabKey = 'params' | 'documents' | 'posters' | 'cases';

interface Props {
  product: PublicProduct;
  onOpenCase: (caseId: string) => void;
}

function PosterThumb({ asset }: { asset: PublicProduct['posters'][number]['previewRef'] }) {
  const url = useAssetUrl(asset);
  if (!url) return <div style={{ height: 110, background: 'var(--pb-workspace)' }} />;
  return <img src={url} alt="海报" />;
}

/** 产品详情（设计图2）：中央大三维 + 右侧信息栏 + 页签 + 下载弹窗。 */
export function ProductDetailPage({ product, onOpenCase }: Props) {
  const { source, content } = useBook();
  const [tab, setTab] = useState<TabKey>('params');
  const [docTarget, setDocTarget] = useState<DocTarget | null>(null);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [stepMsg, setStepMsg] = useState('');

  const model = product.model;
  const price = formatPrice(product.price);

  // 下载策略：forbidden 不显示入口；direct 直接下；password 弹密码框
  const canDirectStep = !!model && product.downloadPolicy === 'direct' && (model.hasStep || model.stepRef);
  const needPwdStep = !!model && product.downloadPolicy === 'password' && !!model.encryptedStepRef;
  const showStep = canDirectStep || needPwdStep;

  const doDirectStep = async () => {
    setStepMsg('');
    const fb = await runDownload(await source.requestStepDownload(product.id));
    setStepMsg(fb.text);
  };

  const openFirstDoc = () => {
    setTab('documents');
    if (product.documents.length === 1) {
      const d = product.documents[0];
      setDocTarget({
        name: d.name,
        kind: d.kind,
        ref: d.previewRef,
        originalRef: d.originalRef,
        originalDownloadable: d.originalDownloadable,
      });
    }
  };
  const openFirstPoster = () => {
    setTab('posters');
    if (product.posters.length === 1) {
      const p = product.posters[0];
      setDocTarget({
        name: p.originalName,
        kind: p.kind === 'pdf' ? 'pdf' : 'image',
        ref: p.previewRef,
        originalRef: p.downloadable ? p.previewRef : null,
        originalDownloadable: p.downloadable,
      });
    }
  };

  // 参数分组
  const paramGroups = useMemo(() => {
    const map = new Map<string, PublicProduct['parameters']>();
    for (const p of product.parameters) {
      const g = p.group || '通用参数';
      if (!map.has(g)) map.set(g, []);
      map.get(g)!.push(p);
    }
    for (const list of map.values()) list.sort((a, b) => a.sort - b.sort);
    return [...map.entries()];
  }, [product]);

  const relatedCases = product.relatedCaseIds
    .map((id) => content.cases.find((c) => c.id === id))
    .filter((c): c is PublicCase => !!c);

  return (
    <div className="pb-client__scroll" style={{ display: 'flex', flexDirection: 'column' }}>
      <div className="pb-detail" style={{ flex: 1 }}>
        {/* 中央三维 */}
        <div className="pb-detail__stage">
          <ProductStage model={model} productId={product.id} height="100%" />
        </div>

        {/* 右侧信息栏 */}
        <div className="pb-detail__side">
          <div className="pb-info">
            <h1>{product.name}</h1>
            <div className="model">{product.modelCode}</div>

            <div className="pb-price-row">
              <span className="label">参考价</span>
              <span className="val">{price.hasPrice ? price.text : '暂无价格'}</span>
              {price.unit && <span className="unit">/ {price.unit}</span>}
            </div>
            <div className="pb-price-note">
              {price.taxInclusive && <span>含税价</span>}
              {product.demoFlag && <span className="pb-badge-demo">演示数据</span>}
              {!price.hasPrice && <span>如需报价请联系工程师</span>}
            </div>

            {product.contacts && <div className="pb-product-contacts" style={{ display: 'grid', gap: 10, margin: '16px 0' }}>
              {(['engineer', 'sales'] as const).map((role) => {
                const person = product.contacts?.[role];
                if (!person) return null;
                return <section key={role} style={{ border: '1px solid var(--pb-border)', borderRadius: 10, padding: 12, fontSize: 13, overflowWrap: 'anywhere' }}>
                  <strong>{role === 'engineer' ? '设计工程师' : '销售人员'}{person.name ? ` · ${person.name}` : ''}</strong>
                  {person.phone && <div style={{ marginTop: 6 }}>电话：{person.phone}</div>}
                  {person.wechat && <div style={{ marginTop: 6 }}>微信：{person.wechat}</div>}
                  {person.email && <div style={{ marginTop: 6 }}>邮箱：{person.email}</div>}
                </section>;
              })}
            </div>}

            <div className="pb-info-actions">
              <button className="pb-btn pb-btn-secondary" onClick={openFirstDoc} disabled={product.documents.length === 0}>
                <IconBook size={17} /> 查看说明书
              </button>
              <button className="pb-btn pb-btn-secondary" onClick={openFirstPoster} disabled={product.posters.length === 0}>
                <IconImage size={17} /> 查看海报
              </button>
              {showStep && (
                <button
                  className="pb-btn pb-btn-primary"
                  onClick={needPwdStep ? () => setPwdOpen(true) : doDirectStep}
                >
                  <IconLock size={16} /> 下载STEP
                </button>
              )}
              {stepMsg && <div className="pb-modal-msg err">{stepMsg}</div>}
            </div>

            {needPwdStep && <div className="pb-download-tip">模型下载需密码，三维查看无需密码。</div>}
            {canDirectStep && <div className="pb-download-tip">三维查看免费，模型原件可直接下载。</div>}
          </div>

          <div className="pb-tabs">
            <button className={tab === 'params' ? 'active' : ''} onClick={() => setTab('params')}>产品参数</button>
            <button className={tab === 'documents' ? 'active' : ''} onClick={() => setTab('documents')}>说明书</button>
            <button className={tab === 'posters' ? 'active' : ''} onClick={() => setTab('posters')}>海报</button>
            <button className={tab === 'cases' ? 'active' : ''} onClick={() => setTab('cases')}>相关案例</button>
          </div>

          <div className="pb-tab-body">
            {tab === 'params' && (
              product.parameters.length === 0 ? (
                <div className="pb-empty">暂无参数</div>
              ) : (
                paramGroups.map(([g, rows]) => (
                  <div key={g}>
                    <div className="pb-param-group">{g}</div>
                    <table className="pb-param-table">
                      <tbody>
                        {rows.map((r) => (
                          <tr key={r.name}>
                            <th>{r.name}</th>
                            <td>{r.value}{r.unit ? ` ${r.unit}` : ''}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))
              )
            )}

            {tab === 'documents' && (
              product.documents.length === 0 ? (
                <div className="pb-empty">暂无说明书</div>
              ) : (
                product.documents.map((d) => (
                  <div className="pb-doc-row" key={d.id}>
                    <IconFile size={26} />
                    <div className="meta">
                      <div className="nm">{d.name}</div>
                      <div className="sub">
                        {d.kind.toUpperCase()} · v{d.version} · {d.lang}
                      </div>
                    </div>
                    <button
                      className="pb-btn pb-btn-secondary pb-btn-sm"
                      onClick={() =>
                        setDocTarget({
                          name: d.name,
                          kind: d.kind,
                          ref: d.previewRef,
                          originalRef: d.originalRef,
                          originalDownloadable: d.originalDownloadable,
                        })
                      }
                    >
                      查看
                    </button>
                  </div>
                ))
              )
            )}

            {tab === 'posters' && (
              product.posters.length === 0 ? (
                <div className="pb-empty">暂无海报</div>
              ) : (
                <div className="pb-poster-grid">
                  {product.posters.map((p) => (
                    <div
                      className="pb-poster-tile"
                      key={p.id}
                      onClick={() =>
                        setDocTarget({
                          name: p.originalName,
                          kind: p.kind === 'pdf' ? 'pdf' : 'image',
                          ref: p.previewRef,
                          originalRef: p.downloadable ? p.previewRef : null,
                          originalDownloadable: p.downloadable,
                        })
                      }
                    >
                      {p.kind === 'image' ? <PosterThumb asset={p.previewRef} /> : (
                        <div style={{ height: 110, display: 'grid', placeItems: 'center' }}>
                          <IconFile size={28} />
                        </div>
                      )}
                      <div className="cap">{p.originalName}</div>
                    </div>
                  ))}
                </div>
              )
            )}

            {tab === 'cases' && (
              relatedCases.length === 0 ? (
                <div className="pb-empty">暂无相关案例</div>
              ) : (
                relatedCases.map((c) => (
                  <div className="pb-doc-row" key={c.id} onClick={() => onOpenCase(c.id)} style={{ cursor: 'pointer' }}>
                    <div style={{ flex: 1 }}>
                      <div className="nm" style={{ fontWeight: 600 }}>{c.name}</div>
                      <div className="sub" style={{ fontSize: 12, color: 'var(--pb-text-3)', marginTop: 2 }}>{c.industry}</div>
                    </div>
                    <span className="pb-btn pb-btn-secondary pb-btn-sm">查看项目 →</span>
                  </div>
                ))
              )
            )}
          </div>
        </div>
      </div>

      {pwdOpen && <StepDownloadModal product={product} onClose={() => setPwdOpen(false)} />}

      {docTarget && (
        <DocOverlay target={docTarget} onClose={() => setDocTarget(null)}>
          {docTarget.kind === 'pdf' && <PdfViewer asset={docTarget.ref} fileName={docTarget.name} />}
          {docTarget.kind === 'docx' && <DocxViewer asset={docTarget.ref} fileName={docTarget.name} />}
          {docTarget.kind === 'image' && <ImageViewer asset={docTarget.ref} fileName={docTarget.name} />}
        </DocOverlay>
      )}
    </div>
  );
}
