import type { SVGProps } from 'react';

/** 线性风格图标（stroke 当前色），与四张参考图保持一致。统一 18px 基准，通过 width/height 覆盖。 */
type P = SVGProps<SVGSVGElement> & { size?: number };
function base({ size = 18, children, ...rest }: P & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const IconBox = (p: P) => base({ ...p, children: <><path d="M21 8l-9-5-9 5v8l9 5 9-5V8z" /><path d="M3 8l9 5 9-5" /><path d="M12 13v8" /></> });
export const IconHome = (p: P) => base({ ...p, children: <><path d="M3 11l9-8 9 8" /><path d="M5 10v10h14V10" /><path d="M10 20v-6h4v6" /></> });
export const IconRoller = (p: P) => base({ ...p, children: <><rect x="3" y="9" width="18" height="6" rx="3" /><path d="M7 9V7M17 9V7M7 15v2M17 15v2" /></> });
export const IconColumns = (p: P) => base({ ...p, children: <><path d="M6 4v16M18 4v16M3 20h18M4 4h16" /></> });
export const IconDisk = (p: P) => base({ ...p, children: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" /></> });
export const IconRobot = (p: P) => base({ ...p, children: <><rect x="7" y="14" width="6" height="6" rx="1" /><path d="M10 14V9h6l3 3" /><circle cx="20" cy="12" r="2" /><path d="M7 20H4" /></> });
export const IconLock = (p: P) => base({ ...p, children: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></> });
export const IconEdit = (p: P) => base({ ...p, children: <><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z" /><path d="M13.5 6.5l3 3" /></> });
export const IconEye = (p: P) => base({ ...p, children: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" /></> });
export const IconEyeOff = (p: P) => base({ ...p, children: <><path d="M3 3l18 18" /><path d="M10.6 5.1A10.9 10.9 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 3.9M6.6 6.6C3.6 8.3 2 12 2 12s3.5 7 10 7c1.8 0 3.4-.5 4.7-1.2" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></> });
export const IconBook = (p: P) => base({ ...p, children: <><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5z" /><path d="M4 19a2 2 0 0 1 2-2h13" /><path d="M9 7h6" /></> });
export const IconImage = (p: P) => base({ ...p, children: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8.5" cy="9" r="1.6" /><path d="M21 16l-5-5-9 8" /></> });
export const IconDownload = (p: P) => base({ ...p, children: <><path d="M12 3v12" /><path d="M7 10l5 5 5-5" /><path d="M4 21h16" /></> });
export const IconSearch = (p: P) => base({ ...p, children: <><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></> });
export const IconUser = (p: P) => base({ ...p, children: <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.5-6 8-6s8 2 8 6" /></> });
export const IconArrowRight = (p: P) => base({ ...p, children: <><path d="M4 12h16" /><path d="M14 6l6 6-6 6" /></> });
export const IconFile = (p: P) => base({ ...p, children: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z" /><path d="M14 3v5h5" /></> });
export const IconPhone = (p: P) => base({ ...p, children: <><path d="M5 4h4l2 5-2.5 1.5a12 12 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" /></> });
export const IconMail = (p: P) => base({ ...p, children: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></> });
export const IconGlobe = (p: P) => base({ ...p, children: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18" /><path d="M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18z" /></> });
export const IconShield = (p: P) => base({ ...p, children: <><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z" /><path d="M9 12l2 2 4-4" /></> });
export const IconFactory = (p: P) => base({ ...p, children: <><path d="M3 21V10l6 4v-4l6 4V6h4v15H3z" /><path d="M7 17h2M12 17h2M17 17h2" /></> });
export const IconCamera = (p: P) => base({ ...p, children: <><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8 7l1.5-3h5L16 7" /><circle cx="12" cy="13" r="3.5" /></> });
export const IconGear = (p: P) => base({ ...p, children: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1" /></> });
export const IconTraffic = (p: P) => base({ ...p, children: <><rect x="8" y="2" width="8" height="20" rx="3" /><circle cx="12" cy="7" r="1.4" /><circle cx="12" cy="12" r="1.4" /><circle cx="12" cy="17" r="1.4" /></> });
export const IconScale = (p: P) => base({ ...p, children: <><path d="M12 3v18" /><path d="M5 7h14" /><path d="M5 7l-2.5 6a3 3 0 0 0 5 0L5 7z" /><path d="M19 7l-2.5 6a3 3 0 0 0 5 0L19 7z" /></> });
export const IconLayout = (p: P) => base({ ...p, children: <><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 12h18M12 3v18" /></> });
export const IconClose = (p: P) => base({ ...p, children: <><path d="M6 6l12 12M18 6L6 18" /></> });
export const IconHeadset = (p: P) => base({ ...p, children: <><path d="M4 13v-1a8 8 0 0 1 16 0v1" /><rect x="3" y="13" width="4" height="6" rx="1.5" /><rect x="17" y="13" width="4" height="6" rx="1.5" /><path d="M20 19a4 4 0 0 1-4 3h-2" /></> });
export const IconCheck = (p: P) => base({ ...p, children: <><path d="M4 12l5 5L20 6" /></> });
export const IconAlert = (p: P) => base({ ...p, children: <><path d="M12 3l10 18H2L12 3z" /><path d="M12 10v5" /><path d="M12 18v.5" /></> });
export const IconBuilding = (p: P) => base({ ...p, children: <><rect x="5" y="3" width="14" height="18" rx="1" /><path d="M9 8h2M13 8h2M9 12h2M13 12h2M9 16h2M13 16h2" /><path d="M9 21v-2h6v2" /></> });
