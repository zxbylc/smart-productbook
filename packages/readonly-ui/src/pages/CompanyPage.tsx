import { useBook } from '../context';
import strengthPoster from '../assets/company/overview.svg';

/** 公司实力页：宣传板 / 简介 / 服务范围 / 能力 / 资质 / 联系方式。 */
export function CompanyPage() {
  const { content } = useBook();
  const company = content.company;

  if (!company) {
    return (
      <div className="pb-page">
        <h1>公司实力</h1>
        <div className="pb-empty">本产品书未包含公司资料。</div>
      </div>
    );
  }

  return (
    <div className="pb-page pb-company-page">
      <h1>公司实力</h1>
      <div className="lead">{content.title}</div>

      <div className="pb-company-poster">
        <img src={strengthPoster} alt="智造产品书 · 工业设备展示" loading="lazy" />
      </div>

      <div className="pb-company-grid">
        <div className="pb-info-block pb-company-intro">
          <h3>公司简介</h3>
          <p>{company.intro}</p>
        </div>
        <div className="pb-info-block">
          <h3>服务范围</h3>
          <p>{company.serviceScope}</p>
        </div>
        <div className="pb-info-block">
          <h3>核心能力</h3>
          <p>{company.capabilities}</p>
        </div>
        {company.qualifications.length > 0 && (
          <div className="pb-info-block">
            <h3>资质与认证</h3>
            <p>{company.qualifications.map((q) => q.name).join('、')}</p>
          </div>
        )}
      </div>
    </div>
  );
}
