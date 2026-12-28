/**
 * ReadOnlyViewer：三端复用的只读三维查看组件（React 18 + three 0.186）。
 * 严格实现 shared/types/viewer.ts 的 ReadOnlyViewerProps / ReadOnlyViewerHandle 契约。
 * 纯展示只读：不内置任何下载/编辑操作（下载由外层弹密码框后另行调用）。
 */
import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { MeasurementPanel } from './MeasurementPanel';
import { DEFAULT_COLOR_MODE, ViewerEngine, type ToolMode, type BgKey, type EngineClipState, type ColorMode, type MeasureMode, type MeasurementState } from './engine/ViewerEngine';
import type {
  ReadOnlyViewerHandle,
  ReadOnlyViewerProps,
} from '../../shared/src/types/viewer';
import type { AssemblyNode, ConversionStats } from '../../shared/src/types/cad';
import type { Axis, Box3, Projection, StandardView } from '../../shared/src/types/common';
import { viewerToolbar } from '../../shared/src/ui/design-tokens';
import '../../shared/ui/theme.css';
import './viewer.css';

const STANDARD_VIEWS: { key: StandardView; label: string }[] = [
  { key: 'front', label: '前' },
  { key: 'back', label: '后' },
  { key: 'left', label: '左' },
  { key: 'right', label: '右' },
  { key: 'top', label: '上' },
  { key: 'bottom', label: '下' },
  { key: 'iso', label: '等轴测' },
];

const BG_OPTIONS: { key: BgKey; label: string }[] = [
  { key: 'light', label: '浅灰' },
  { key: 'white', label: '白' },
  { key: 'dark', label: '深' },
];

const AXIS_LABEL: Record<Axis, string> = { x: 'X', y: 'Y', z: 'Z' };

export const ReadOnlyViewer = React.forwardRef<ReadOnlyViewerHandle, ReadOnlyViewerProps>(
  function ReadOnlyViewer(props, ref) {
    const containerRef = useRef<HTMLDivElement>(null);
    const overlayRef = useRef<HTMLDivElement>(null);
    const engineRef = useRef<ViewerEngine | null>(null);
    const propsRef = useRef(props);
    propsRef.current = props;

    const [status, setStatus] = useState<'loading' | 'error' | 'ready' | 'empty' | 'nowebgl'>('loading');
    const webglFailedRef = useRef(false);
    const [errorMsg, setErrorMsg] = useState('');
    const [stats, setStats] = useState<ConversionStats | null>(null);
    const [bbox, setBbox] = useState<Box3 | null>(null);
    /** 三维区域全屏（桌面端走主进程原生窗口全屏；浏览器走 HTML 全屏）。 */
    const [viewerFullscreen, setViewerFullscreen] = useState(false);
    const viewerFsRef = useRef(false);
    const viewerRootRef = useRef<HTMLDivElement | null>(null);

    const [toolMode, setToolMode] = useState<ToolMode>('rotate');
    const [projection, setProjection] = useState<Projection>('perspective');
    const [bg, setBg] = useState<BgKey>(props.background === 'dark' ? 'dark' : 'light');
    const [popover, setPopover] = useState<null | 'views' | 'clip' | 'display' | 'grid'>(null);
    const [measuring, setMeasuring] = useState(false);
    const [measurement, setMeasurement] = useState<MeasurementState>({ mode: 'entities', pointCount: 0, resultCount: 0, result: null, message: '', complete: false });
    const [pivotPicking, setPivotPicking] = useState(false);
    const [groundPicking, setGroundPicking] = useState(false);
    const [groundCustom, setGroundCustom] = useState(false);
    const [colorMode, setColorMode] = useState<ColorMode>(DEFAULT_COLOR_MODE);
    const [autoRotate, setAutoRotate] = useState(false);
    const [gridOn, setGridOn] = useState(true);
    const [shadowOn, setShadowOn] = useState(true);
    const [treeCollapsed, setTreeCollapsed] = useState(false);
    /** 引擎重建（切换产品）时恢复当前显示偏好。 */
    const prefsRef = useRef({ colorMode, autoRotate, gridOn, shadowOn });
    prefsRef.current = { colorMode, autoRotate, gridOn, shadowOn };
    const [clipState, setClipState] = useState<Record<Axis, EngineClipState>>({
      x: { enabled: false, reverse: false, value: 0 },
      y: { enabled: false, reverse: false, value: 0 },
      z: { enabled: false, reverse: false, value: 0 },
    });
    const [explode, setExplode] = useState(0);

    // 装配树 UI 状态
    const [expanded, setExpanded] = useState<Set<string>>(() => new Set([props.assembly.root.id]));
    const [filter, setFilter] = useState('');
    const [visMap, setVisMap] = useState<Record<string, boolean>>(() => {
      const m: Record<string, boolean> = {};
      for (const [id, n] of Object.entries(props.assembly.index)) m[id] = n.visible;
      return m;
    });
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const transparentSet = useRef<Set<string>>(new Set());

    // ------------------------------------------------ 初始化引擎 + 加载 GLB
    useEffect(() => {
      const container = containerRef.current;
      const overlay = overlayRef.current;
      if (!container || !overlay) return;

      const engine = new ViewerEngine({
        container,
        overlay,
        callbacks: {
          onMeasureChange: (active, _count, state) => {
            setMeasuring(active);
            setMeasurement(state);
          },
          onGroundChange: (picking, custom, gridEnabled) => {
            setGroundPicking(picking);
            setGroundCustom(custom);
            setGridOn(gridEnabled);
          },
          onPivotChange: (picked) => {
            if (picked) setPivotPicking(false);
          },
          onWebGLUnavailable: () => {
            // WebGL 不可用：不抛异常，显示容器内友好占位；装配树/参数等外层区域不受影响。
            webglFailedRef.current = true;
            setStatus('nowebgl');
          },
        },
      });
      engineRef.current = engine;
      engine.setTouchEnabled(props.enableTouch !== false);
      // 显示偏好（切换产品重建引擎时保持 UI 一致）
      engine.setColorMode(prefsRef.current.colorMode);
      engine.setAutoRotate(prefsRef.current.autoRotate);
      engine.setGridEnabled(prefsRef.current.gridOn);
      engine.setShadowEnabled(prefsRef.current.shadowOn);
      // 自动化验收/现场排查用的只读入口（相机姿态、配色等）
      (window as unknown as { __pbViewer?: ViewerEngine }).__pbViewer = engine;
      if (props.initialView && !webglFailedRef.current) engine.setView(props.initialView);

      let cancelled = false;
      setStatus('loading');
      (async () => {
        try {
          const buf = await propsRef.current.getGlb();
          if (cancelled || webglFailedRef.current) return;
          const s = await engine.load(buf, propsRef.current.assembly);
          if (cancelled) return;
          setStats(s);
          setBbox(engine.getBBox());
          setStatus(s.meshCount === 0 ? 'empty' : 'ready');
          propsRef.current.onReady?.(s);
        } catch (e) {
          if (cancelled || webglFailedRef.current) return;
          const msg = e instanceof Error ? e.message : String(e);
          setErrorMsg(msg);
          setStatus('error');
          propsRef.current.onError?.(msg);
        }
      })();

      return () => {
        cancelled = true;
        webglFailedRef.current = false;
        engine.dispose();
        engineRef.current = null;
        if ((window as unknown as { __pbViewer?: ViewerEngine }).__pbViewer === engine) {
          delete (window as unknown as { __pbViewer?: ViewerEngine }).__pbViewer;
        }
      };
      // viewerKey 变化 = 切换产品，强制重建场景
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [props.viewerKey]);

    // ------------------------------------------------ 三维区域全屏
    // 桌面端（Electron）HTML requestFullscreen 在部分 Windows 环境会卡住：窗口变大但
    // document.fullscreenElement 不生效、Promise 永不返回。这里优先调用主进程原生窗口全屏
    // （app:setFullscreen），并用 CSS 把查看器铺满整个窗口；浏览器环境回退 HTML 全屏。
    type FullscreenAppApi = {
      setFullscreen?: (on: boolean) => Promise<{ ok: boolean; data?: boolean }>;
      isFullscreen?: () => Promise<boolean>;
      onFullscreenChanged?: (cb: (on: boolean) => void) => () => void;
    };
    const getAppApi = (): FullscreenAppApi | undefined =>
      (window as unknown as { api?: { app?: FullscreenAppApi } }).api?.app;

    const setViewerFullscreenMode = useCallback(async (on: boolean) => {
      viewerFsRef.current = on;
      setViewerFullscreen(on);
      const app = getAppApi();
      const root = viewerRootRef.current;
      const doc = document as Document & {
        webkitExitFullscreen?: () => Promise<void>;
        webkitFullscreenElement?: Element | null;
      };
      try {
        if (app?.setFullscreen) {
          const r = await app.setFullscreen(on);
          if (!r || r.ok === false) throw new Error('全屏切换失败');
          return;
        }
        if (on) {
          // 浏览器：优先标准 Fullscreen API；iPhone Safari 等不支持元素全屏的环境
          // 直接回退为 CSS 全屏（.pb-viewer--fullscreen），保证手机点「全屏」一定生效。
          const el = root as unknown as {
            requestFullscreen?: () => Promise<void>;
            webkitRequestFullscreen?: () => Promise<void>;
          } | null;
          const request = el?.requestFullscreen || el?.webkitRequestFullscreen;
          if (el && request) {
            try {
              await request.call(el);
              return; // 原生全屏成功；铺满样式由 .pb-viewer--fullscreen 负责
            } catch {
              /* 权限拒绝/不支持：走 CSS 伪全屏 */
            }
          }
          document.documentElement.classList.add('pb-viewer-pseudo-fs');
          return;
        }
        // 退出：先退浏览器原生全屏，再清理 CSS 伪全屏
        if (document.fullscreenElement) {
          try { await document.exitFullscreen(); } catch { /* ignore */ }
        } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
          try { await doc.webkitExitFullscreen(); } catch { /* ignore */ }
        }
        document.documentElement.classList.remove('pb-viewer-pseudo-fs');
      } catch {
        document.documentElement.classList.remove('pb-viewer-pseudo-fs');
        viewerFsRef.current = false;
        setViewerFullscreen(false);
      }
    }, []);

    // 主进程全屏状态（F11 / Esc / 系统退出）同步；HTML 全屏回退监听 fullscreenchange。
    useEffect(() => {
      const app = getAppApi();
      const off = app?.onFullscreenChanged?.((on) => {
        // 主进程全屏切换（真实键盘 F11/Esc/系统退出）时，查看器同步铺满/还原；
        // 这样用户在客户视图预览里按 F11 也能直接得到全屏三维画面。
        viewerFsRef.current = on;
        setViewerFullscreen(on);
      });
      const onHtmlFullscreenChange = () => {
        if (!document.fullscreenElement && viewerFsRef.current && !app?.setFullscreen) {
          viewerFsRef.current = false;
          setViewerFullscreen(false);
        }
      };
      document.addEventListener('fullscreenchange', onHtmlFullscreenChange);
      return () => {
        off?.();
        document.removeEventListener('fullscreenchange', onHtmlFullscreenChange);
      };
    }, []);

    // 查看器全屏时按 Esc 退出（主进程 before-input-event 已处理时会先拦截；此为兜底）。
    useEffect(() => {
      if (!viewerFullscreen) return;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        void setViewerFullscreenMode(false);
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [viewerFullscreen, setViewerFullscreenMode]);

    // 离开查看器（关闭客户视图预览）时确保退出原生全屏 + 清理手机端 CSS 伪全屏锁滚动。
    useEffect(() => {
      return () => {
        document.documentElement.classList.remove('pb-viewer-pseudo-fs');
        if (!viewerFsRef.current) return;
        const app = getAppApi();
        void app?.setFullscreen?.(false);
      };
    }, []);

    // ------------------------------------------------ 命令式 Handle
    useImperativeHandle(ref, () => ({
      fit: () => engineRef.current?.fit(),
      setView: (v) => engineRef.current?.setView(v),
      setProjection: (p) => {
        engineRef.current?.setProjection(p);
        setProjection(p);
      },
      setBackground: (b) => {
        const bgKey: BgKey = b === 'dark' ? 'dark' : 'light'; // 缺口：white 见开发记录
        engineRef.current?.setBackground(bgKey);
        setBg(bgKey);
      },
      setFullscreen: (on) => void setViewerFullscreenMode(on),
      showAll: () => {
        engineRef.current?.showAll();
        const m: Record<string, boolean> = {};
        for (const id of Object.keys(propsRef.current.assembly.index)) m[id] = true;
        setVisMap(m);
      },
      setNodeVisible: (id, visible) => {
        engineRef.current?.setNodeVisible(id, visible);
        setVisMap((prev) => ({ ...prev, [id]: visible }));
      },
      isolate: (id) => {
        engineRef.current?.isolate(id);
        refreshVisMap();
      },
      setNodeOpacity: (id, opacity) => engineRef.current?.setNodeOpacity(id, opacity),
      setClip: (axis, enabled, reverse, value) => {
        engineRef.current?.setClip(axis, enabled, reverse, value);
        syncClipUI(axis);
      },
      startMeasure: () => { setPivotPicking(false); setPopover(null); engineRef.current?.startMeasure(); },
      cancelMeasure: () => engineRef.current?.cancelMeasure(),
      getBBox: () => engineRef.current?.getBBox() ?? null,
      setExplode: (f) => {
        engineRef.current?.setExplode(f);
        setExplode(f);
      },
      resetExplode: () => {
        engineRef.current?.resetExplode();
        setExplode(0);
      },
      captureImage: (w, h) => engineRef.current?.captureImage(w, h) ?? Promise.resolve(''),
      dispose: () => engineRef.current?.dispose(),
    }), []);

    const refreshVisMap = () => {
      const asm = propsRef.current.assembly;
      const m: Record<string, boolean> = {};
      for (const [id, n] of Object.entries(asm.index)) m[id] = n.visible;
      setVisMap(m);
    };

    const syncClipUI = (axis: Axis) => {
      const eng = engineRef.current;
      if (!eng) return;
      setClipState((prev) => ({ ...prev, [axis]: eng.getClipState(axis) }));
    };

    // ------------------------------------------------ 树操作
    const toggleExpand = (id: string) => {
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    };

    const selectNode = (id: string) => {
      engineRef.current?.setNodeHighlight(id);
      setSelectedId(id);
      propsRef.current.onSelectNode?.(id);
    };

    const toggleVisible = (id: string, visible: boolean) => {
      engineRef.current?.setNodeVisible(id, visible);
      setVisMap((prev) => ({ ...prev, [id]: visible }));
    };

    const clickIsolate = (id: string) => {
      engineRef.current?.isolate(id);
      refreshVisMap();
      setPopover(null);
    };

    const clickTransparent = (id: string) => {
      const eng = engineRef.current;
      if (!eng) return;
      if (transparentSet.current.has(id)) {
        eng.setNodeOpacity(id, 1);
        transparentSet.current.delete(id);
      } else {
        eng.setNodeOpacity(id, 0.3);
        transparentSet.current.add(id);
      }
    };

    // ------------------------------------------------ 画布点击（测量拾取）
    const downPos = useRef<{ x: number; y: number; id: number; moved: boolean } | null>(null);
    const onPointerDown = (e: React.PointerEvent) => {
      // 工具栏、树、弹层点击不能穿透到其下方模型；右键/双指手势不作测量拾取。
      if (!(e.target as HTMLElement).closest('.pb-viewer-canvas') || e.button !== 0 || !e.isPrimary) { downPos.current = null; return; }
      downPos.current = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false };
    };
    const onPointerMove = (e: React.PointerEvent) => {
      if (!e.buttons && (e.target as HTMLElement).closest('.pb-viewer-canvas')) engineRef.current?.previewMeasure(e.clientX,e.clientY);
      else engineRef.current?.clearMeasureHover();
      const d = downPos.current;
      if (d && (d.id !== e.pointerId || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6)) d.moved = true;
    };
    const onPointerUp = (e: React.PointerEvent) => {
      const d = downPos.current;
      downPos.current = null;
      if (!d || d.moved || d.id !== e.pointerId || e.button !== 0 || !e.isPrimary) return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return;
      engineRef.current?.handleCanvasClick(e.clientX, e.clientY);
    };

    // ------------------------------------------------ Gizmo 点击
    const onGizmoClick = (e: React.MouseEvent) => {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const v = engineRef.current?.gizmoPick(e.clientX - rect.left, e.clientY - rect.top);
      if (v) engineRef.current?.setView(v);
    };

    const startMeasurement = (mode: MeasureMode) => {
      setPivotPicking(false);
      engineRef.current?.startMeasure(mode);
      setPopover(null);
    };
    const startGroundSelection = () => {
      setPivotPicking(false);
      engineRef.current?.setGroundPickMode(true);
      setPopover(null);
    };

    const treeBeforeMeasurement = useRef<boolean | null>(null);
    useEffect(() => {
      const root = viewerRootRef.current;
      if (!measuring) { if (treeBeforeMeasurement.current !== null) { setTreeCollapsed(treeBeforeMeasurement.current); treeBeforeMeasurement.current=null; } return; }
      if (!root) return;
      const update = () => { if (root.clientWidth < 760 && treeBeforeMeasurement.current === null) { treeBeforeMeasurement.current=treeCollapsed; setTreeCollapsed(true); } };
      update(); const observer=new ResizeObserver(update); observer.observe(root); return () => observer.disconnect();
    }, [measuring]);

    // 工具面板与底部工具栏按实际高度避让，保留窄窗口的全部工具。
    useEffect(() => {
      const root = viewerRootRef.current;
      if (!root || status !== 'ready') return;
      const toolbar = root.querySelector<HTMLElement>('.pb-floating-toolbar');
      const panel = root.querySelector<HTMLElement>('.pb-tool-panel');
      const update = () => {
        const vr=root.getBoundingClientRect();
        const blockers=Array.from(root.querySelectorAll<HTMLElement>(':scope > .pb-gizmo, :scope > .pb-bbox-chip, :scope > .pb-viewer-fs-fab'));
        const top=Math.max(48,...blockers.map(el=>el.getBoundingClientRect().bottom-vr.top))+12;
        root.style.setProperty('--pb-measure-top',top+'px');
        root.style.setProperty('--pb-toolbar-height', `${toolbar?.getBoundingClientRect().height ?? 0}px`);
        root.style.setProperty('--pb-tool-panel-height', `${panel?.getBoundingClientRect().height ?? 0}px`);
      };
      const observer = new ResizeObserver(update);
      observer.observe(root);
      if (toolbar) observer.observe(toolbar);
      if (panel) observer.observe(panel);
      update();
      return () => observer.disconnect();
    }, [status, measuring, groundPicking, pivotPicking, viewerFullscreen]);

    useEffect(() => {
      const onEscape = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        if (measuring && !engineRef.current?.getMeasurementState().engineering?.settings.pinned) engineRef.current?.cancelMeasure();
        if (groundPicking) engineRef.current?.setGroundPickMode(false);
        if (pivotPicking) { engineRef.current?.setPivotPickMode(false); setPivotPicking(false); }
      };
      const onDelete = (e: KeyboardEvent) => {
        if (!measuring || !['Delete','Backspace'].includes(e.key)) return;
        if ((e.target as HTMLElement)?.closest('input,select,textarea,[contenteditable=true]')) return;
        e.preventDefault(); engineRef.current?.undoMeasurePoint();
      };
      document.addEventListener('keydown', onDelete);
      document.addEventListener('keydown', onEscape);
      return () => { document.removeEventListener('keydown', onEscape); document.removeEventListener('keydown', onDelete); };
    }, [measuring, groundPicking, pivotPicking]);

    // ------------------------------------------------ 工具条动作
    const toolbarAction = (key: string) => {
      const eng = engineRef.current;
      if (!eng || status !== 'ready') return;
      if (key === 'rotate' || key === 'pan' || key === 'zoom') {
        eng.setToolMode(key);
        setToolMode(key);
      } else if (key === 'standard') {
        setPopover((p) => (p === 'views' ? null : 'views'));
      } else if (key === 'section') {
        setPopover((p) => (p === 'clip' ? null : 'clip'));
      } else if (key === 'display') {
        setPopover((p) => (p === 'display' ? null : 'display'));
      } else if (key === 'measure') {
        if (measuring) eng.cancelMeasure();
        else startMeasurement(measurement.mode);
      } else if (key === 'pivot') {
        const next = !pivotPicking;
        if (next && measuring) eng.cancelMeasure();
        setPivotPicking(next);
        eng.setPivotPickMode(next);
      } else if (key === 'grid') {
        setPopover((p) => p === 'grid' ? null : 'grid');
      } else if (key === 'shadow') {
        const next = !shadowOn;
        eng.setShadowEnabled(next);
        setShadowOn(next);
      } else if (key === 'fullscreen') {
        void setViewerFullscreenMode(!viewerFsRef.current);
      }
    };

    // 弹层（标准视图/剖切/显示）点空白自动收起：点画布、装配树、右侧详情或页面其它区域都关闭；
    // 点弹层内部或底部工具条按钮时不关闭（工具条按钮自己负责切换）。
    useEffect(() => {
      if (!popover) return;
      const onPointerDownOutside = (e: PointerEvent) => {
        const t = e.target as HTMLElement | null;
        if (!t) return;
        if (t.closest('.pb-popover') || t.closest('.pb-floating-toolbar')) return;
        setPopover(null);
      };
      const onKeyDownEsc = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setPopover(null);
      };
      document.addEventListener('pointerdown', onPointerDownOutside, true);
      document.addEventListener('keydown', onKeyDownEsc, true);
      return () => {
        document.removeEventListener('pointerdown', onPointerDownOutside, true);
        document.removeEventListener('keydown', onKeyDownEsc, true);
      };
    }, [popover]);

    // 定图：仅当外层传入 onCaptureImage 时启用（管理端编辑工作台“上传封面/定图”场景）。
    const captureForCover = async () => {
      const eng = engineRef.current;
      if (!eng || status !== 'ready' || !propsRef.current.onCaptureImage) return;
      try {
        const dataUrl = await eng.captureImage(1600, 1200);
        await propsRef.current.onCaptureImage(dataUrl);
      } catch {
        /* 截图失败由外层提示；不打断查看 */
      }
    };

    const applyBackground = (key: BgKey) => {
      engineRef.current?.setBackground(key);
      setBg(key);
    };

    const applyProjection = (p: Projection) => {
      engineRef.current?.setProjection(p);
      setProjection(p);
    };

    // ------------------------------------------------ 树渲染
    const filterLower = filter.trim().toLowerCase();
    const nodeMatches = (n: AssemblyNode): boolean => {
      if (!filterLower) return true;
      if (n.name.toLowerCase().includes(filterLower)) return true;
      return n.children.some(filterMatch);
    };
    const filterMatch = (n: AssemblyNode): boolean => {
      if (!filterLower) return true;
      return nodeMatches(n);
    };

    const renderNode = (n: AssemblyNode, depth: number) => {
      if (filterLower && !nodeMatches(n)) return null;
      const hasChildren = n.children.length > 0;
      const isOpen = filterLower || expanded.has(n.id);
      const checked = visMap[n.id] !== false;
      return (
        <div key={n.id}>
          <div
            className={`pb-tree-row ${selectedId === n.id ? 'active' : ''}`}
            style={{ paddingLeft: 6 + depth * 14 }}
            onClick={() => selectNode(n.id)}
          >
            <button
              className="pb-tree-tri"
              onClick={(e) => {
                e.stopPropagation();
                toggleExpand(n.id);
              }}
              style={{ visibility: hasChildren ? 'visible' : 'hidden' }}
            >
              {isOpen ? '▾' : '▸'}
            </button>
            <input
              type="checkbox"
              checked={checked}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => toggleVisible(n.id, e.target.checked)}
            />
            <span className="pb-tree-name" title={n.name}>
              {n.kind === 'assembly' ? '▣' : '◻'} {n.name}
            </span>
            <span className="pb-tree-actions" onClick={(e) => e.stopPropagation()}>
              <button title="隔离" onClick={() => clickIsolate(n.id)}>⊘</button>
              <button title="透明" onClick={() => clickTransparent(n.id)}>◐</button>
              <button title="隐藏" onClick={() => toggleVisible(n.id, false)}>🙈</button>
            </span>
          </div>
          {hasChildren && isOpen && n.children.map((c) => renderNode(c, depth + 1))}
        </div>
      );
    };

    const h = props.height ?? 520;
    const style = typeof h === 'number' ? { height: h } : { height: h };

    return (
      <div
        ref={viewerRootRef}
        className={`pb-viewer ${viewerFullscreen ? 'pb-viewer--fullscreen' : ''} ${props.treeLayout === 'docked' && props.showTree !== false && status === 'ready' ? 'pb-viewer--docked' : ''} ${measuring || groundPicking || pivotPicking ? 'pb-viewer--tool-active' : ''} ${measuring ? 'pb-viewer--measure-open' : ''} ${props.className ?? ''}`}
        style={{ ...style, ...(props.style ?? {}) }}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerMove={onPointerMove}
        onPointerCancel={() => { downPos.current = null; }}
        onContextMenu={(e) => e.preventDefault()}
      >
        {/* three 画布挂载点 */}
        <div ref={containerRef} className="pb-viewer-canvas" />
        {/* Gizmo 标签挂载点（引擎每帧更新位置） */}
        <div ref={overlayRef} className="pb-gizmo" onClick={onGizmoClick} />

        {/* 左上：装配树浮层 */}
        {props.showTree !== false && status === 'ready' && (
          <div className={`pb-tree-overlay ${treeCollapsed ? 'collapsed' : ''}`}>
            <div className="pb-tree-head">
              <span>装配树</span>
              {!treeCollapsed && (
                <button
                  className="pb-btn pb-btn-ghost pb-btn-sm"
                  onClick={() => {
                    engineRef.current?.showAll();
                    refreshVisMap();
                  }}
                >
                  全部显示
                </button>
              )}
              <button
                className="pb-tree-collapse"
                title={treeCollapsed ? '展开装配树' : '收起装配树'}
                aria-expanded={!treeCollapsed}
                onClick={() => setTreeCollapsed((v) => !v)}
              >
                {treeCollapsed ? '展开' : '收起'}
              </button>
            </div>
            {!treeCollapsed && (
              <>
                <input
                  className="pb-tree-search"
                  placeholder="检索零件…"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
                <div className="pb-tree-body">{renderNode(props.assembly.root, 0)}</div>
              </>
            )}
          </div>
        )}

        {/* 右上：包围盒尺寸（参考） */}
        {status === 'ready' && bbox && (
          <div className="pb-bbox-chip">
            包围盒（参考）：{bbox.size.x.toFixed(1)} × {bbox.size.y.toFixed(1)} × {bbox.size.z.toFixed(1)} mm
          </div>
        )}

        {/* 客户用独立全屏按钮：不依赖底部工具栏横向滚动 */}
        {status === 'ready' && (
          <button
            className="pb-viewer-fs-fab"
            title={viewerFullscreen ? '退出全屏' : '全屏查看三维'}
            onClick={() => toolbarAction('fullscreen')}
          >
            <ToolbarIcon k="fullscreen" />
            <span>{viewerFullscreen ? '退出全屏' : '全屏'}</span>
          </button>
        )}

        {measuring && <MeasurementPanel state={measurement} engine={engineRef.current} onMode={startMeasurement} exploded={explode>0}/>}

        {groundPicking && <div className="pb-measure-hint pb-tool-panel" role="region" aria-label="选择地面基准">
          <div className="pb-tool-panel-row"><strong>重新选择地面基准</strong><button className="pb-btn pb-btn-ghost pb-btn-sm" onClick={() => engineRef.current?.setGroundPickMode(false)}>取消选择</button></div>
          <div className="pb-tool-panel-note">点击模型上的平面：网格原点移到选中位置，网格与阴影面按该面法线对齐。曲面仅取点击处三角面的方向；不会修改模型坐标。</div>
        </div>}

        {/* 固定原点提示条 */}
        {pivotPicking && (
          <div className="pb-measure-hint pb-tool-panel">
            固定原点：点击模型表面，把旋转中心设到该点；之后旋转 / 缩放都会围绕新原点
            <button
              className="pb-btn pb-btn-ghost pb-btn-sm"
              onClick={() => {
                engineRef.current?.setPivotPickMode(false);
                setPivotPicking(false);
              }}
            >
              退出
            </button>
          </div>
        )}

        {/* 爆炸面板（右下） */}
        {props.explodeSupported !== false && status === 'ready' && (
          <div className="pb-explode-panel">
            <span>爆炸展示</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={explode}
              onChange={(e) => {
                const f = Number(e.target.value);
                engineRef.current?.setExplode(f);
                setExplode(f);
              }}
            />
            <button
              className="pb-btn pb-btn-ghost pb-btn-sm"
              onClick={() => {
                engineRef.current?.resetExplode();
                setExplode(0);
              }}
            >
              复位
            </button>
          </div>
        )}

        {popover === 'grid' && <div className="pb-popover pb-popover-ground" role="region" aria-label="地面网格设置">
          <div className="pb-tool-panel-row"><strong>地面网格</strong><button className="pb-btn pb-btn-ghost pb-btn-sm" onClick={() => setPopover(null)}>关闭</button></div>
          <div className="pb-pop-section"><span>网格显示</span><button className={'pb-toggle' + (gridOn ? ' on' : '')} onClick={() => { engineRef.current?.setGridEnabled(!gridOn); setGridOn(!gridOn); }}>{gridOn ? '隐藏网格' : '显示网格'}</button></div>
          <div className="pb-ground-status">当前基准：{groundCustom ? '自选模型表面' : '默认地面（模型 Y 下沿）'}</div>
          <div className="pb-ground-actions"><button className="pb-btn pb-btn-primary pb-btn-sm" onClick={startGroundSelection}>重新选择基准</button><button className="pb-btn pb-btn-secondary pb-btn-sm" onClick={() => engineRef.current?.resetGroundReference()}>恢复默认基准</button></div>
          <div className="pb-clip-note">点选平面重新定向网格与阴影，不改动模型、旋转原点或测量坐标。Esc 可取消选择。</div>
        </div>}

        {/* 弹层：标准视图 */}
        {popover === 'views' && (
          <div className="pb-popover pb-popover-view">
            <div className="pb-pop-grid">
              {STANDARD_VIEWS.map((v) => (
                <button key={v.key} onClick={() => { engineRef.current?.setView(v.key); setPopover(null); }}>
                  {v.label}
                </button>
              ))}
            </div>
            <div className="pb-pop-section">
              <span>投影</span>
              <div className="pb-seg">
                {(['perspective', 'orthographic'] as Projection[]).map((p) => (
                  <button key={p} className={projection === p ? 'on' : ''} onClick={() => applyProjection(p)}>
                    {p === 'perspective' ? '透视' : '正交'}
                  </button>
                ))}
              </div>
            </div>
            <div className="pb-pop-section">
              <span>背景</span>
              <div className="pb-seg">
                {BG_OPTIONS.map((o) => (
                  <button key={o.key} className={bg === o.key ? 'on' : ''} onClick={() => applyBackground(o.key)}>
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 弹层：显示（配色/自动旋转/网格/阴影）— 参考 PMS 三维查看器 */}
        {popover === 'display' && (
          <div className="pb-popover pb-popover-display">
            <div className="pb-pop-section" style={{ marginTop: 0 }}>
              <span>配色</span>
              <div className="pb-seg">
                {(
                  [
                    ['metal', '原生金属'],
                    ['auto', '自动配色'],
                    ['steel', '金属灰'],
                    ['file', '文件原色'],
                  ] as [ColorMode, string][]
                ).map(([k, label]) => (
                  <button
                    key={k}
                    aria-pressed={colorMode === k}
                    className={colorMode === k ? 'on' : ''}
                    onClick={() => {
                      engineRef.current?.setColorMode(k);
                      setColorMode(k);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="pb-pop-section">
              <span>自动旋转</span>
              <button
                className={'pb-toggle' + (autoRotate ? ' on' : '')}
                onClick={() => {
                  const v = !autoRotate;
                  engineRef.current?.setAutoRotate(v);
                  setAutoRotate(v);
                }}
              >
                {autoRotate ? '已开启' : '已关闭'}
              </button>
            </div>
            <div className="pb-pop-section">
              <span>地面网格</span>
              <button
                className={'pb-toggle' + (gridOn ? ' on' : '')}
                onClick={() => {
                  const v = !gridOn;
                  engineRef.current?.setGridEnabled(v);
                  setGridOn(v);
                }}
              >
                {gridOn ? '显示' : '隐藏'}
              </button>
            </div>
            <div className="pb-ground-actions"><button className="pb-btn pb-btn-secondary pb-btn-sm" onClick={startGroundSelection}>重新选择地面基准</button><button className="pb-btn pb-btn-ghost pb-btn-sm" onClick={() => engineRef.current?.resetGroundReference()}>恢复默认基准</button></div>
            <div className="pb-pop-section">
              <span>阴影</span>
              <button
                className={'pb-toggle' + (shadowOn ? ' on' : '')}
                onClick={() => {
                  const v = !shadowOn;
                  engineRef.current?.setShadowEnabled(v);
                  setShadowOn(v);
                }}
              >
                {shadowOn ? '显示' : '隐藏'}
              </button>
            </div>
            <div className="pb-clip-note">
              原生金属保留模型配色，缺少颜色时模拟金属表面。单指旋转，双指缩放或平移。
            </div>
          </div>
        )}

        {/* 弹层：剖切 */}
        {popover === 'clip' && (
          <div className="pb-popover pb-popover-clip">
            {(['x', 'y', 'z'] as Axis[]).map((axis) => {
              const c = clipState[axis];
              const eng = engineRef.current;
              const box = eng ? eng.getBBox() : null;
              const min = box ? box.min[axis] : -100;
              const max = box ? box.max[axis] : 100;
              return (
                <div key={axis} className="pb-clip-row">
                  <label>
                    <input
                      type="checkbox"
                      checked={c.enabled}
                      onChange={(e) => {
                        eng?.setClip(axis, e.target.checked, c.reverse, c.value);
                        syncClipUI(axis);
                      }}
                    />
                    剖切 {AXIS_LABEL[axis]}
                  </label>
                  <input
                    type="range"
                    min={min}
                    max={max}
                    step={0.5}
                    value={c.value}
                    disabled={!c.enabled}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      eng?.setClip(axis, c.enabled, c.reverse, v);
                      syncClipUI(axis);
                    }}
                  />
                  <label className="pb-clip-rev">
                    <input
                      type="checkbox"
                      checked={c.reverse}
                      disabled={!c.enabled}
                      onChange={(e) => {
                        eng?.setClip(axis, c.enabled, e.target.checked, c.value);
                        syncClipUI(axis);
                      }}
                    />
                    反向
                  </label>
                </div>
              );
            })}
            <div className="pb-clip-note">剖切仅改变当前显示，不修改模型；位置单位 mm（参考）。</div>
          </div>
        )}

        {/* 底部居中浮动工具条 */}
        {props.showToolbar !== false && (
          <div className="pb-floating-toolbar">
            {viewerToolbar.map((item, i) =>
              'divider' in item && item.divider ? (
                <div key={`d${i}`} className="divider" />
              ) : (
                <button
                  key={(item as { key: string }).key}
                  title={(item as { label: string }).label}
                  className={
                    ((item as { key: string }).key === 'measure' && measuring) ||
                    ((item as { key: string }).key === 'pivot' && pivotPicking) ||
                    ((item as { key: string }).key === 'grid' && gridOn) ||
                    ((item as { key: string }).key === 'shadow' && shadowOn) ||
                    ((item as { key: string }).key === toolMode)
                      ? 'on'
                      : ''
                  }
                  onClick={() => toolbarAction((item as { key: string }).key)}
                >
                  <ToolbarIcon k={(item as { key: string }).key} />
                  <span className="pb-tb-label">{(item as { label: string }).label}</span>
                </button>
              ),
            )}
            <div className="divider" />
            {props.onCaptureImage && (
              <button title="定图：用当前三维画面设为产品封面" onClick={() => void captureForCover()}>
                <ToolbarIcon k="capture" />
                <span className="pb-tb-label">定图</span>
              </button>
            )}
            <div className="divider" />
            <span className="unit">单位：mm</span>
          </div>
        )}

        {/* 加载 / 失败 / 空状态 */}
        {status === 'loading' && (
          <div className="pb-state-mask">
            <div className="pb-state-card">
              <div className="pb-spinner" />
              <div>正在加载三维模型…</div>
            </div>
          </div>
        )}
        {status === 'error' && (
          <div className="pb-state-mask">
            <div className="pb-state-card">
              <div className="pb-error-ico">!</div>
              <div>三维模型加载失败</div>
              <div className="pb-state-sub">{errorMsg}</div>
            </div>
          </div>
        )}
        {status === 'empty' && (
          <div className="pb-state-mask">
            <div className="pb-state-card">
              <div className="pb-empty-ico">∅</div>
              <div>该产品暂无可见三维模型</div>
            </div>
          </div>
        )}
        {status === 'nowebgl' && (
          <div className="pb-state-mask">
            <div className="pb-state-card">
              <div className="pb-error-ico">!</div>
              <div>当前环境不支持 WebGL，无法显示三维模型</div>
              <div className="pb-state-sub">请在支持 WebGL 的浏览器或客户端中查看；本页面其他内容不受影响</div>
            </div>
          </div>
        )}
        {/* ready 时也可显示 stats 角标（调试/封面信息） */}
        {status === 'ready' && stats && (
          <div className="pb-stats-chip">
            零件 {stats.partCount} · 三角 {stats.triangleCount.toLocaleString()} · 顶点{' '}
            {stats.vertexCount.toLocaleString()}
          </div>
        )}
      </div>
    );
  },
);

/** 线性风格小图标（内联 SVG，与参考图一致）。 */
function ToolbarIcon({ k }: { k: string }) {
  const s = { width: 16, height: 16 };
  switch (k) {
    case 'rotate':
      return (
        <svg {...s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M21 12a9 9 0 1 1-3-6.7" />
          <path d="M21 3v6h-6" />
        </svg>
      );
    case 'pan':
      return (
        <svg {...s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M8 12h8M12 8v8" />
          <path d="M15 5l-3-2-3 2M15 19l-3 2-3-2M5 9l-2 3 2 3M19 9l2 3-2 3" />
        </svg>
      );
    case 'zoom':
      return (
        <svg {...s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <circle cx="11" cy="11" r="6" />
          <path d="M20 20l-4-4M11 8v6M8 11h6" />
        </svg>
      );
    case 'standard':
      return (
        <svg {...s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" />
          <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
        </svg>
      );
    case 'section':
      return (
        <svg {...s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M4 14h16M4 14l3-9h10l3 9" />
          <path d="M7 14v7M17 14v7" />
        </svg>
      );
    case 'measure':
      return (
        <svg {...s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M3 17L17 3l4 4L7 21H3v-4z" />
          <path d="M8 12l2 2M11 9l2 2M14 6l2 2" />
        </svg>
      );
    case 'pivot':
      return (
        <svg {...s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <circle cx="12" cy="12" r="6" />
          <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
          <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'display':
      return (
        <svg {...s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-0.8 2-1.8 0-1.6-1.6-2.2-1.6-3.7 0-1.2 1-2.1 2.2-2.1H17a4 4 0 0 0 4-4C21 6 17 3 12 3z" />
          <circle cx="7.5" cy="10.5" r="1" />
          <circle cx="10" cy="7" r="1" />
          <circle cx="14.5" cy="7.5" r="1" />
        </svg>
      );
    case 'grid':
      return (
        <svg {...s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M4 4h16v16H4zM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16" />
        </svg>
      );
    case 'shadow':
      return (
        <svg {...s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" />
        </svg>
      );
    case 'fullscreen':
      return (
        <svg {...s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
        </svg>
      );
    case 'capture':
      return (
        <svg {...s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M4 8h3l1.6-2h6.8L17 8h3v11H4V8z" />
          <circle cx="12" cy="13" r="3.2" />
        </svg>
      );
    default:
      return null;
  }
}

export default ReadOnlyViewer;
