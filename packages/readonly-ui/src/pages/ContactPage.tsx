import { useBook } from '../context';
import { IconPhone, IconMail, IconGlobe } from '../icons';
import strengthPoster from '../assets/company/overview.svg';

/** 联系我们页：左侧公司实力宣传板，右侧公司信息与联系方式。 */
export function ContactPage() {
  const { content } = useBook();
  const company = content.company;
  const c = company?.contact;

  return (
    <div className="pb-page pb-company-page pb-client__scroll">
      <h1>联系我们</h1>
      <div className="lead">欢迎咨询产品选型、定制方案与技术支持。</div>

      <div className="pb-company-hero">
        <div className="pb-company-poster">
          <img src={strengthPoster} alt="智造产品书 · 工业设备展示" loading="lazy" />
        </div>
        <div className="pb-company-side">
          <div className="pb-info-block">
            <h3>公司简介</h3>
            <p>{company?.intro || '暂无公司简介。'}</p>
          </div>
          <div className="pb-info-block">
            <h3>服务范围</h3>
            <p>{company?.serviceScope || '暂无服务范围。'}</p>
          </div>
          <div className="pb-info-block">
            <h3>核心能力</h3>
            <p>{company?.capabilities || '暂无核心能力。'}</p>
          </div>
          {!!company?.qualifications?.length && (
            <div className="pb-info-block">
              <h3>资质与认证</h3>
              <p>{company.qualifications.map((q) => q.name).join('、')}</p>
            </div>
          )}
          <div className="pb-info-block">
            <h3>联系方式</h3>
            <div className="pb-contact-line"><IconPhone size={16} /> {c?.phone || '—'}</div>
            <div className="pb-contact-line"><IconMail size={16} /> {c?.email || '—'}</div>
            <div className="pb-contact-line"><IconGlobe size={16} /> {c?.website || '—'}</div>
          </div>
          <div className="pb-info-block">
            <h3>工作时间</h3>
            <p>周一至周五 9:00—18:00（法定节假日除外）。</p>
          </div>
        </div>
      </div>
    </div>
  );
}
