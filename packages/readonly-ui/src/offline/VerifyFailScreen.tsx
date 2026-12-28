import { IconAlert } from '../icons';

/** 离线模式整屏校验失败页：内容被篡改/哈希不符/版本不匹配时显示，不打开内容。 */
export function VerifyFailScreen({ message }: { message: string }) {
  return (
    <div className="pb-verify-fail">
      <div className="ico"><IconAlert size={44} /></div>
      <h2>校验失败，内容可能已被篡改</h2>
      <p>{message || '内容签名或完整性校验未通过，已停止打开。请联系发行方获取完整、未修改的产品书。'}</p>
    </div>
  );
}
