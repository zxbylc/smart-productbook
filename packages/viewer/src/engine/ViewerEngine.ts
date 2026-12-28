/**
 * ReadOnlyViewer 三维引擎（three.js 0.186，无框架依赖）。
 * 对外只暴露本组件需要的能力；装配树映射、剖切、测量、爆炸、Gizmo 全部在此实现。
 * 单位：模型顶点已由 CAD 转换包烘焙为 mm（见 shared/types/cad.ts），本引擎不再缩放。
 */
import * as THREE from 'three';
import { metalFinish, type Finish } from './metalFinish';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshMeasureFeatures } from './meshMeasureFeatures';
import { DEFAULT_MEASURE_SETTINGS, measureEntities, distanceRows, pointRows, angleAtVertex, formatMeasureRow, rowUnit, type MeasureSettings, type MeasureEntity, type MeasureRow } from './engineeringMeasurement';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { circleThroughThreePoints, closedPolylinePerimeter, type MeasureMode, type MeasureResult, type MeasurementState } from './measurementGeometry';
export type { MeasureMode, MeasurementState } from './measurementGeometry';
import type {
  AssemblyTree,
  AssemblyNode,
  ConversionStats,
} from '../../../shared/src/types/cad';
import type { Axis, Box3, Projection, StandardView } from '../../../shared/src/types/common';

export type ToolMode = 'rotate' | 'pan' | 'zoom';
/** 内部背景档位；shared 的 Background 枚举只有 light/dark/gradient，缺 white，见开发记录缺口说明。 */
export type BgKey = 'light' | 'white' | 'dark';

export interface EngineClipState {
  enabled: boolean;
  reverse: boolean;
  value: number;
}

export interface EngineCallbacks {
  /** 测量状态变化（进入/退出/点数变化），由 React 层显示提示。 */
  onMeasureChange?: (active: boolean, resultCount: number, state: MeasurementState) => void;
  onGroundChange?: (picking: boolean, custom: boolean, gridEnabled: boolean) => void;
  /** 固定原点拾取完成（旋转中心已更改），由 React 层退出拾取态。 */
  onPivotChange?: (picked: boolean) => void;
  /** Gizmo 标签容器需要渲染由引擎每帧更新（内部使用）。 */
  onReady?: () => void;
  /** WebGL 上下文创建失败（无 WebGL 环境），由 React 层显示友好占位，不白屏。 */
  onWebGLUnavailable?: (message: string) => void;
}

const AXIS_VEC: Record<Axis, THREE.Vector3> = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};

const VIEW_DIR: Record<StandardView, THREE.Vector3> = {
  front: new THREE.Vector3(0, 0, 1),
  back: new THREE.Vector3(0, 0, -1),
  left: new THREE.Vector3(-1, 0, 0),
  right: new THREE.Vector3(1, 0, 0),
  top: new THREE.Vector3(0, 1, 0),
  bottom: new THREE.Vector3(0, -1, 0),
  iso: new THREE.Vector3(1, 1, 1).normalize(),
};

/** Gizmo 方向中文标签：+X=右 -X=左 +Y=上 -Y=下 +Z=前 -Z=后 */
const GIZMO_LABELS: { axis: Axis; sign: 1 | -1; text: string }[] = [
  { axis: 'x', sign: 1, text: '右' },
  { axis: 'x', sign: -1, text: '左' },
  { axis: 'y', sign: 1, text: '上' },
  { axis: 'y', sign: -1, text: '下' },
  { axis: 'z', sign: 1, text: '前' },
  { axis: 'z', sign: -1, text: '后' },
];

const BG_COLORS: Record<BgKey, number> = {
  light: 0xeceef2,
  white: 0xffffff,
  dark: 0x20242b,
};

export type ColorMode = 'metal' | 'auto' | 'steel' | 'file';
export const DEFAULT_COLOR_MODE: ColorMode = 'metal';

/**
 * 工程配色
 * 接近真实机加工材料色，比原先“红/蓝/橙/绿/紫/青”六色循环克制，整机看起来像设备而不是玩具。
 * 同名零件确定性取色，刷新不变。
 */
const ENGINE_PALETTE: [number, number, number][] = [
  [0.72, 0.74, 0.77],
  [0.84, 0.85, 0.87],
  [0.76, 0.78, 0.80],
  [0.65, 0.68, 0.72],
  [0.80, 0.62, 0.32],
  [0.88, 0.72, 0.42],
  [0.90, 0.91, 0.93],
  [0.52, 0.55, 0.60],
  [0.30, 0.62, 0.72],
  [0.78, 0.36, 0.32],
  [0.45, 0.68, 0.42],
  [0.86, 0.72, 0.30],
  [0.38, 0.42, 0.48],
  [0.68, 0.52, 0.72],
  [0.35, 0.55, 0.68],
  [0.72, 0.45, 0.32],
];

function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function autoColorFor(name: string, index: number): THREE.Color {
  const key = (name || '').trim() || `#${index}`;
  const [r, g, b] = ENGINE_PALETTE[hashString(key) % ENGINE_PALETTE.length];
  return new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
}

function steelColor(): THREE.Color {
  return new THREE.Color().setRGB(0.74, 0.76, 0.79, THREE.SRGBColorSpace);
}

interface ExplodeEntry {
  id: string;
  obj: THREE.Object3D;
  basePosition: THREE.Vector3;
  dir: THREE.Vector3;
}

interface MeshRec {
  mesh: THREE.Mesh;
  materials: THREE.MeshStandardMaterial[];
  origOpacity: number;
  origTransparent: boolean;
  origEmissive: THREE.Color;
  origEmissiveIntensity: number;
  finishes: { file: Finish; metal: Finish }[];
  partName: string;
  partIndex: number;
}

export class ViewerEngine {
  private container: HTMLElement;
  private overlay: HTMLElement;
  private cb: EngineCallbacks;

  private renderer!: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private persp!: THREE.PerspectiveCamera;
  private ortho!: THREE.OrthographicCamera;
  /** 旋转/缩放/平移的视点中心（替代 OrbitControls.target，自由翻滚不会重置姿态）。 */
  private target = new THREE.Vector3();
  private root: THREE.Group | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private shadowFloor: THREE.Mesh | null = null;
  private gridHelper: THREE.GridHelper | null = null;
  private ambientLight: THREE.HemisphereLight | null = null;
  private fillLight: THREE.DirectionalLight | null = null;

  private assembly: AssemblyTree | null = null;
  /** nodeId -> GLB 节点对象 */
  private nodeObjs = new Map<string, THREE.Object3D>();
  /** nodeId -> 该子树下的网格（含材质副本） */
  private meshRecs = new Map<string, MeshRec[]>();
  /** 全部网格的基础信息（上色模式切换时统一刷新）。 */
  private allMeshRecs: MeshRec[] = [];
  private materialSet = new Set<THREE.MeshStandardMaterial>();
  private explodeEntries: ExplodeEntry[] = [];
  private modelBox = new THREE.Box3();
  private modelSize = new THREE.Vector3();
  private assemblyCenter = new THREE.Vector3();

  private raf = 0;
  private resizeObs: ResizeObserver | null = null;
  private disposed = false;
  /** WebGL 上下文创建失败时为 true：引擎降级为占位态，不渲染、不抛异常。 */
  private webglFailed = false;
  /** 上一次 resize 生效的容器尺寸（loop 每帧自愈合检测 0→n / 重排）。 */
  private lastW = 0;
  private lastH = 0;

  // 投影 / 背景
  private projection: Projection = 'perspective';
  private bg: BgKey = 'light';
  private keyLight!: THREE.DirectionalLight;

  // 交互（自由翻滚 + 触屏）：交互设计
  private colorMode: ColorMode = DEFAULT_COLOR_MODE;
  private toolMode: ToolMode = 'rotate';
  private touchEnabled = true;
  private autoRotate = false;
  private spinLast = 0;
  private gridOn = true;
  private shadowOn = true;
  private gesture: 'none' | 'rotate' | 'pan' | 'zoom' | 'roll' = 'none';
  private pointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private pinchMid = { x: 0, y: 0 };
  private lastPointer = { x: 0, y: 0, pointerType: 'mouse' };
  private detachControls: (() => void) | null = null;

  // 视图过渡动画
  private tween: {
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromTarget: THREE.Vector3;
    toTarget: THREE.Vector3;
    fromUp: THREE.Vector3;
    toUp: THREE.Vector3;
    t0: number;
    dur: number;
  } | null = null;

  // 剖切
  private clip: Record<Axis, { plane: THREE.Plane; enabled: boolean; reverse: boolean; value: number }> = {
    x: { plane: new THREE.Plane(new THREE.Vector3(1, 0, 0), 0), enabled: false, reverse: false, value: 0 },
    y: { plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), enabled: false, reverse: false, value: 0 },
    z: { plane: new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), enabled: false, reverse: false, value: 0 },
  };

  // 测量
  private measureGroup = new THREE.Group();
  private measureHover = new THREE.Group();
  private measureHoverAt = 0;
  private measuring = false;
  private measurePoints: THREE.Vector3[] = [];
  private measureMode: MeasureMode = 'entities';
  private measureSettings: MeasureSettings = { ...DEFAULT_MEASURE_SETTINGS };
  private measureEntities: MeasureEntity[] = [];
  private measureRows: MeasureRow[] = [];
  private measureFeatures = new MeshMeasureFeatures();
  private measureHistory: { id: number; mode: MeasureMode; title: string; rows: MeasureRow[]; points: THREE.Vector3[]; entities: MeasureEntity[]; complete: boolean }[] = [];
  private measureHistoryId = 0;
  private measureResult: MeasureResult | null = null;
  private measureResultCount = 0;
  private measureMessage = '';
  private measureComplete = false;
  private groundPicking = false;
  private groundReference: { origin: THREE.Vector3; normal: THREE.Vector3 } | null = null;
  private raycaster = new THREE.Raycaster();

  // 固定原点（旋转中心）拾取
  private pivotPicking = false;

  // 高亮 / 透明
  private selectedId: string | null = null;

  // Gizmo
  private gizmoScene = new THREE.Scene();
  private gizmoCamera = new THREE.OrthographicCamera(-1.2, 1.2, 1.2, -1.2, 0.1, 10);
  private gizmoHitMeshes: THREE.Mesh[] = [];
  private gizmoLabels: { el: HTMLElement; axis: Axis; sign: 1 | -1 }[] = [];
  private gizmoSize = 96;

  // 全屏
  private onFullscreenChange = () => {
    /* 由 React 层监听容器上的 fullscreenchange */
  };

  constructor(opts: { container: HTMLElement; overlay: HTMLElement; callbacks?: EngineCallbacks }) {
    this.container = opts.container;
    this.overlay = opts.overlay;
    this.cb = opts.callbacks ?? {};
    // WebGL 不可用容错：创建渲染器失败不抛异常，回调 React 显示友好占位。
    try {
      this.initRenderer();
    } catch (err) {
      this.webglFailed = true;
      this.cb.onWebGLUnavailable?.(
        err instanceof Error ? err.message : String(err),
      );
      return;
    }
    this.initLights();
    this.initControls();
    this.initGizmo();
    this.scene.add(this.measureGroup);
    this.scene.add(this.measureHover);
    this.measureGroup.visible = false;
    this.onFullscreenChange = this.onFullscreenChange.bind(this);
    document.addEventListener('fullscreenchange', this.onFullscreenChange);
    // 容器尺寸自适应：ResizeObserver 覆盖 flex/grid 重排、单列布局、设备旋转、全屏切换。
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(this.container);
    this.resize();
    // 挂载后布局完成前再补两帧 resize（容器 0→有高度的初始场景）。
    requestAnimationFrame(() => {
      this.resize();
      requestAnimationFrame(() => this.resize());
    });
    this.loop();
  }

  // ------------------------------------------------------------------ 初始化

  private initRenderer() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const el = this.renderer.domElement;
    el.style.position = 'absolute';
    el.style.inset = '0';
    el.style.width = '100%';
    el.style.height = '100%';
    // 触屏：手势全部交给引擎处理，禁止浏览器把拖动解释成滚动/双指缩放页面
    el.style.touchAction = 'none';
    el.style.userSelect = 'none';
    el.style.cursor = 'grab';
    this.renderer.localClippingEnabled = true;
    this.renderer.setClearColor(BG_COLORS.light, 1);
    // 颜色与色调（参考 PMS 三维查看器的实测结论）：sRGB 输出 + ACES 色调映射，避免颜色过曝发白
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.container.appendChild(el);

    const w = this.container.clientWidth || 800;
    const h = this.container.clientHeight || 600;
    this.persp = new THREE.PerspectiveCamera(45, w / h, 0.5, 200000);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -50000, 50000);
    this.persp.position.set(300, 220, 380);
    this.ortho.position.copy(this.persp.position);
  }

  private initLights() {
    // IBL 环境贴图（RoomEnvironment）+ 主光（阴影）+ 弱补光，接近真实设备观感；
    // 旧实现“环境光 0.75 + 两盏平行光”总强度偏高，金属面容易发白。
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      pmrem.compileEquirectangularShader();
      const envScene = new RoomEnvironment();
      this.envRT = pmrem.fromScene(envScene, 0.04);
      this.scene.environment = this.envRT.texture;
      this.scene.environmentIntensity = 0.55;
      pmrem.dispose();
      envScene.dispose?.();
    } catch {
      /* 无环境贴图时退回基础光照，不影响可用性 */
    }
    this.ambientLight = new THREE.HemisphereLight(0xffffff, 0x8d99a6, 0.35);
    this.scene.add(this.ambientLight);
    this.keyLight = new THREE.DirectionalLight(0xffffff, 2.0);
    this.keyLight.position.set(1, 1.6, 1.1);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.02;
    this.scene.add(this.keyLight);
    this.scene.add(this.keyLight.target);
    this.fillLight = new THREE.DirectionalLight(0xbfd4ff, 0.35);
    this.fillLight.position.set(-1, -0.6, -1);
    this.scene.add(this.fillLight);
  }

  private initControls() {
    this.setToolMode('rotate');
    this.detachControls = this.attachPointerControls(this.renderer.domElement);
  }

  setTouchEnabled(on: boolean) {
    this.touchEnabled = on;
  }

  setToolMode(mode: ToolMode) {
    this.toolMode = mode;
  }

  // ------------------------------------------------------------------ 交互（自由翻滚 + 触屏）

  /**
   * 指针/触屏手势（交互设计）
   * - 鼠标：左键拖动 = 自由翻滚；右键拖动 = 平移；Shift+左键 = 缩放；
   *         Ctrl/⌘+左键 = 平移；Alt+左键 = 绕视线翻滚；滚轮 = 以光标为中心缩放；双击 = 适配视图。
   * - 触屏：单指拖动 = 自由翻滚；双指捏合 = 缩放；双指拖动 = 平移。
   * 旋转用四元数直接改相机姿态，绕过 OrbitControls 的 phi∈[0,π] 结构性限制，
   * 因此可以一直向上/向下翻转到背面、底面甚至倒置，不会“到顶就卡住”。
   */
  private attachPointerControls(el: HTMLCanvasElement): () => void {
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        if (!this.touchEnabled) return;
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        el.setPointerCapture?.(e.pointerId);
        if (this.pointers.size === 1) {
          this.gesture = 'rotate';
          this.lastPointer = { x: e.clientX, y: e.clientY, pointerType: 'touch' };
        } else if (this.pointers.size === 2) {
          this.beginPinch();
        }
        return;
      }
      if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
      this.lastPointer = { x: e.clientX, y: e.clientY, pointerType: 'mouse' };
      const modifier = e.altKey ? 'roll' : e.shiftKey ? 'zoom' : e.ctrlKey || e.metaKey ? 'pan' : null;
      if (e.button === 0) this.gesture = (modifier as typeof this.gesture) ?? this.toolMode;
      else if (e.button === 1) this.gesture = 'rotate';
      else this.gesture = 'pan';
      el.setPointerCapture?.(e.pointerId);
      el.style.cursor = 'grabbing';
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        if (!this.pointers.has(e.pointerId)) return;
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.pointers.size >= 2) {
          this.updatePinch();
          return;
        }
        const dx = e.clientX - this.lastPointer.x;
        const dy = e.clientY - this.lastPointer.y;
        this.lastPointer = { x: e.clientX, y: e.clientY, pointerType: 'touch' };
        this.applyGesture(this.gesture, dx, dy);
        return;
      }
      if (this.gesture === 'none') return;
      const dx = e.movementX || e.clientX - this.lastPointer.x;
      const dy = e.movementY || e.clientY - this.lastPointer.y;
      this.lastPointer = { x: e.clientX, y: e.clientY, pointerType: 'mouse' };
      this.applyGesture(this.gesture, dx, dy);
    };

    const endPointer = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        this.pointers.delete(e.pointerId);
        if (this.pointers.size === 0) {
          this.gesture = 'none';
          this.pinchDist = 0;
        } else if (this.pointers.size === 1) {
          const p = [...this.pointers.values()][0];
          this.gesture = 'rotate';
          this.lastPointer = { x: p.x, y: p.y, pointerType: 'touch' };
        }
        return;
      }
      this.gesture = 'none';
      el.style.cursor = 'grab';
    };

    const onWheel = (e: WheelEvent) => {
      if (e.deltaY === 0) return;
      e.preventDefault();
      this.zoomAt(e.clientX, e.clientY, e.deltaY > 0 ? 1.12 : 1 / 1.12);
    };
    const onDblClick = () => this.fit();
    const prevent = (e: Event) => e.preventDefault();

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', endPointer);
    el.addEventListener('pointercancel', endPointer);
    el.addEventListener('lostpointercapture', endPointer);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('dblclick', onDblClick);
    el.addEventListener('contextmenu', prevent);
    el.addEventListener('auxclick', prevent);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', endPointer);
      el.removeEventListener('pointercancel', endPointer);
      el.removeEventListener('lostpointercapture', endPointer);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('dblclick', onDblClick);
      el.removeEventListener('contextmenu', prevent);
      el.removeEventListener('auxclick', prevent);
    };
  }

  private applyGesture(g: typeof this.gesture, dx: number, dy: number) {
    if (g === 'rotate') this.tumble(dx, dy);
    else if (g === 'pan') this.panBy(dx, dy);
    else if (g === 'zoom') this.dollyBy(Math.exp(dy * 0.006));
    else if (g === 'roll') this.roll(dx + dy);
  }

  /** 绕相机自身右轴/上轴旋转位置与朝向：无限翻滚，无极点限制。 */
  private tumble(dx: number, dy: number) {
    const c = this.camera;
    const k = 0.0075;
    const right = new THREE.Vector3().setFromMatrixColumn(c.matrix, 0).normalize();
    const up = new THREE.Vector3().setFromMatrixColumn(c.matrix, 1).normalize();
    const q = new THREE.Quaternion()
      .setFromAxisAngle(up, -dx * k)
      .multiply(new THREE.Quaternion().setFromAxisAngle(right, -dy * k));
    const v = c.position.clone().sub(this.target).applyQuaternion(q);
    c.position.copy(this.target).add(v);
    c.quaternion.premultiply(q);
    c.updateMatrixWorld();
  }

  private roll(amount: number) {
    const c = this.camera;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -amount * 0.006);
    c.quaternion.multiply(q);
    c.updateMatrixWorld();
  }

  /** 屏幕像素平移：沿相机右/上方向移动相机与视点（不改朝向）。 */
  private panBy(dx: number, dy: number) {
    const c = this.camera;
    const el = this.renderer.domElement;
    const h = el.clientHeight || 600;
    let k: number;
    if (this.projection === 'orthographic') {
      const halfH = (this.ortho.top - this.ortho.bottom) / 2 / this.ortho.zoom || 100;
      k = (2 * halfH) / h;
    } else {
      const dist = c.position.distanceTo(this.target);
      k = (2 * dist * Math.tan(THREE.MathUtils.degToRad(this.persp.fov) / 2)) / h;
    }
    const right = new THREE.Vector3().setFromMatrixColumn(c.matrix, 0).multiplyScalar(-dx * k);
    const up = new THREE.Vector3().setFromMatrixColumn(c.matrix, 1).multiplyScalar(dy * k);
    const delta = right.add(up);
    c.position.add(delta);
    this.target.add(delta);
    c.updateMatrixWorld();
  }

  /** 以屏幕坐标为中心缩放（滚轮 / 双指捏合）：保持光标下的点尽量不动。 */
  private zoomAt(clientX: number, clientY: number, factor: number) {
    const c = this.camera;
    if (this.projection === 'orthographic') {
      this.ortho.zoom = THREE.MathUtils.clamp(this.ortho.zoom * factor, 0.02, 80);
      this.ortho.updateProjectionMatrix();
      return;
    }
    const rect = this.renderer.domElement.getBoundingClientRect();
    const nx = ((clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
    const ny = -((clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), c);
    const hits = this.root ? this.raycaster.intersectObjects(this.root.children, true) : [];
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(
      new THREE.Vector3().subVectors(c.position, this.target).normalize(),
      this.target,
    );
    const pivot = new THREE.Vector3();
    if (hits.length) pivot.copy(hits[0].point);
    else if (!this.raycaster.ray.intersectPlane(plane, pivot)) pivot.copy(this.target);
    const dist = c.position.distanceTo(this.target);
    if (!Number.isFinite(dist) || dist <= 0) return;
    const nd = THREE.MathUtils.clamp(dist * factor, Math.max(this.persp.near * 2, 0.001), this.persp.far * 0.9);
    const real = nd / dist;
    this.target.lerp(pivot, 1 - real);
    c.position.sub(pivot).multiplyScalar(real).add(pivot);
    c.updateMatrixWorld();
  }

  private dollyBy(factor: number) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
  }

  private beginPinch() {
    const pts = [...this.pointers.values()];
    if (pts.length < 2) return;
    this.pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
    this.pinchMid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
    this.gesture = 'none';
  }

  private updatePinch() {
    const pts = [...this.pointers.values()];
    if (pts.length < 2) return;
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
    const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
    if (this.pinchDist > 0) this.zoomAt(this.pinchMid.x, this.pinchMid.y, this.pinchDist / dist);
    const dx = mid.x - this.pinchMid.x;
    const dy = mid.y - this.pinchMid.y;
    if (dx || dy) this.panBy(dx, dy);
    this.pinchDist = dist;
    this.pinchMid = mid;
  }

  /** 自动旋转：绕相机自身“上轴”匀速转（翻滚后依然自然）。 */
  setAutoRotate(on: boolean) {
    this.autoRotate = on;
    this.spinLast = 0;
  }

  isAutoRotate() {
    return this.autoRotate;
  }

  private spinCamera(now: number) {
    const dt = this.spinLast ? Math.min((now - this.spinLast) / 1000, 0.1) : 0;
    this.spinLast = now;
    if (dt <= 0) return;
    const c = this.camera;
    const up = new THREE.Vector3().setFromMatrixColumn(c.matrix, 1).normalize();
    const q = new THREE.Quaternion().setFromAxisAngle(up, -dt * 0.55);
    const v = c.position.clone().sub(this.target).applyQuaternion(q);
    c.position.copy(this.target).add(v);
    c.quaternion.premultiply(q);
    c.updateMatrixWorld();
  }

  // ------------------------------------------------------------------ 材质 / 环境

  /** 切换时只更新材质参数，保留剖切、选中和透明状态。 */
  setColorMode(mode: ColorMode) {
    this.colorMode = mode;
    this.applyColorMode();
  }

  getColorMode(): ColorMode {
    return this.colorMode;
  }

  private applyColorMode() {
    const mode = this.colorMode;
    this.scene.environmentIntensity = mode === 'metal' ? 0.62 : 0.55;
    for (const rec of this.allMeshRecs) {
      const override = mode === 'steel' ? steelColor()
        : mode === 'auto' ? autoColorFor(rec.partName, rec.partIndex) : null;
      rec.materials.forEach((mat, i) => {
        const { file, metal } = rec.finishes[i];
        const finish = mode === 'metal' ? metal : file;
        mat.color.copy(override ?? finish.color);
        if (!mat.isMeshStandardMaterial) return;
        // 无环境反射时减少金属度，避免背光侧变黑。
        mat.metalness = override ? 0.18 : mode === 'metal' && !this.scene.environment
          ? Math.min(0.32, finish.metalness) : finish.metalness;
        mat.roughness = override ? 0.42 : finish.roughness;
      });
    }
  }

  setGridEnabled(on: boolean) {
    this.gridOn = on;
    if (this.gridHelper) this.gridHelper.visible = on;
  }

  setShadowEnabled(on: boolean) {
    this.shadowOn = on;
    this.renderer.shadowMap.enabled = on;
    this.keyLight.castShadow = on;
    for (const m of this.materialSet) m.needsUpdate = true;
  }

  /** 模型加载完成后：地面阴影、网格、主光阴影范围。 */
  private updateModelEnvironment() {
    // 移除旧的辅助对象
    if (this.shadowFloor) {
      this.scene.remove(this.shadowFloor);
      this.shadowFloor.geometry.dispose();
      (this.shadowFloor.material as THREE.Material).dispose();
      this.shadowFloor = null;
    }
    if (this.gridHelper) {
      this.scene.remove(this.gridHelper);
      this.gridHelper.geometry.dispose();
      (this.gridHelper.material as THREE.Material).dispose();
      this.gridHelper = null;
    }
    if (this.modelBox.isEmpty()) return;
    const size = this.modelBox.getSize(new THREE.Vector3());
    const center = this.modelBox.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 1) || 1;

    // 地面：只接收阴影，让模型“站在地面上”而不是悬浮
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(maxDim * 6, maxDim * 6),
      new THREE.ShadowMaterial({ opacity: 0.22 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(center.x, this.modelBox.min.y - maxDim * 0.002, center.z);
    floor.receiveShadow = true;
    floor.name = '__pb_floor';
    this.shadowFloor = floor;
    this.scene.add(floor);

    // 网格（工程参考）
    const grid = new THREE.GridHelper(maxDim * 4, 20, 0xaab4c2, 0xd4dae3);
    const gm = grid.material as THREE.Material | THREE.Material[];
    if (Array.isArray(gm)) gm.forEach((m) => ((m as THREE.Material).transparent = true));
    else gm.transparent = true;
    (grid.material as THREE.Material).opacity = 0.35;
    grid.position.set(center.x, this.modelBox.min.y, center.z);
    grid.visible = this.gridOn;
    this.gridHelper = grid;
    this.scene.add(grid);

    // 主光阴影范围跟随模型包围盒
    const radius = Math.max(size.length() / 2, 1e-3);
    this.keyLight.position.set(center.x + radius * 0.9, center.y + radius * 1.5, center.z + radius * 0.9);
    this.keyLight.target.position.copy(center);
    this.keyLight.target.updateMatrixWorld();
    const cam = this.keyLight.shadow.camera;
    cam.left = -radius;
    cam.right = radius;
    cam.top = radius;
    cam.bottom = -radius;
    cam.near = 1e-3;
    cam.far = radius * 6;
    cam.updateProjectionMatrix();
    this.applyGroundReference();
  }

  /** 重新选地面只改变辅助网格/阴影，不旋转模型或改动 CAD 坐标。 */
  setGroundPickMode(on: boolean) {
    if (on) { this.cancelMeasure(); this.pivotPicking = false; }
    this.groundPicking = on;
    this.cb.onGroundChange?.(on, !!this.groundReference, this.gridOn);
  }

  getGroundReference() {
    return { picking: this.groundPicking, custom: !!this.groundReference,
      origin: this.groundReference?.origin.toArray() ?? null,
      normal: this.groundReference?.normal.toArray() ?? null };
  }

  setGroundReference(origin: THREE.Vector3, normal: THREE.Vector3): boolean {
    if (![origin.x, origin.y, origin.z, normal.x, normal.y, normal.z].every(Number.isFinite) || normal.lengthSq() < 1e-20) return false;
    const n = normal.clone().normalize();
    // 选中底面/背面时仍让法线朝向模型主体，避免阴影接收面翻到模型外侧。
    if (n.dot(this.modelBox.getCenter(new THREE.Vector3()).sub(origin)) < 0) n.negate();
    this.groundReference = { origin: origin.clone(), normal: n };
    this.groundPicking = false;
    this.setGridEnabled(true);
    this.applyGroundReference();
    this.cb.onGroundChange?.(false, true, this.gridOn);
    return true;
  }

  resetGroundReference() {
    this.groundReference = null;
    this.groundPicking = false;
    this.updateModelEnvironment();
    this.cb.onGroundChange?.(false, false, this.gridOn);
  }

  private applyGroundReference() {
    const reference = this.groundReference;
    if (!reference) return;
    const { origin, normal } = reference;
    const rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
    if (this.gridHelper) { this.gridHelper.position.copy(origin); this.gridHelper.quaternion.copy(rotation); }
    const offset = Math.max(this.modelSize.x, this.modelSize.y, this.modelSize.z, 1) * 0.002;
    if (this.shadowFloor) {
      this.shadowFloor.position.copy(origin).addScaledVector(normal, -offset);
      this.shadowFloor.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    }
    const center = this.modelBox.getCenter(new THREE.Vector3());
    const radius = Math.max(this.modelSize.length() / 2, 1e-3);
    this.keyLight.position.copy(new THREE.Vector3(0.9, 1.5, 0.9).multiplyScalar(radius).applyQuaternion(rotation).add(center));
  }

  /** 只读相机诊断（自动化验收“旋转是否被限制”用）：phi>π 表示已翻过极点。 */
  getCameraState() {
    const c = this.camera;
    const v = new THREE.Vector3().subVectors(c.position, this.target);
    const len = v.length() || 1;
    const phi = Math.acos(THREE.MathUtils.clamp(v.y / len, -1, 1));
    const right = new THREE.Vector3().setFromMatrixColumn(c.matrix, 0).normalize();
    const camUp = new THREE.Vector3().setFromMatrixColumn(c.matrix, 1).normalize();
    return {
      phi,
      phiDeg: (phi * 180) / Math.PI,
      roll: Math.abs(right.y),
      upY: camUp.y,
      distance: len,
      target: this.target.toArray() as [number, number, number],
      position: c.position.toArray() as [number, number, number],
      colorMode: this.colorMode,
      autoRotate: this.autoRotate,
      projection: this.projection,
    };
  }

  private initGizmo() {
    // 立方体边线
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const edges = new THREE.EdgesGeometry(boxGeo);
    this.gizmoScene.add(new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0x33415c })));
    // 半透明立方体面
    const cube = new THREE.Mesh(boxGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, depthWrite: false }));
    this.gizmoScene.add(cube);
    // 三个轴向箭头（线段）：X 红 / Y 绿 / Z 蓝
    const mkAxis = (dir: THREE.Vector3, color: number) => {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), dir.clone().multiplyScalar(1.35)]);
      this.gizmoScene.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color })));
    };
    mkAxis(new THREE.Vector3(1, 0, 0), 0xe5484d);
    mkAxis(new THREE.Vector3(0, 1, 0), 0x18a058);
    mkAxis(new THREE.Vector3(0, 0, 1), 0x1d70ff);
    // 六个可点击的小平面（朝外）
    GIZMO_LABELS.forEach(({ axis, sign }) => {
      const n = AXIS_VEC[axis].clone().multiplyScalar(sign);
      const hit = new THREE.Mesh(
        new THREE.PlaneGeometry(3, 3),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }),
      );
      hit.position.copy(n.clone().multiplyScalar(0.56));
      hit.lookAt(n.clone().multiplyScalar(2));
      hit.userData.axis = axis;
      hit.userData.sign = sign;
      this.gizmoHitMeshes.push(hit);
      this.gizmoScene.add(hit);
      // 中文标签 DOM
      const el = document.createElement('div');
      el.className = 'pb-gizmo-label';
      el.textContent = GIZMO_LABELS.find((l) => l.axis === axis && l.sign === sign)!.text;
      this.overlay.appendChild(el);
      this.gizmoLabels.push({ el, axis, sign });
    });
  }

  /** 在 gizmo 区域内点击（localX/localY 为容器内像素，左上角为 0,0） */
  gizmoPick(localX: number, localY: number): StandardView | null {
    const nx = (localX / this.gizmoSize) * 2 - 1;
    const ny = -(localY / this.gizmoSize) * 2 + 1;
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(nx, ny), this.gizmoCamera);
    const hits = rc.intersectObjects(this.gizmoHitMeshes, false);
    if (!hits.length) return null;
    const { axis, sign } = hits[0].object.userData as { axis: Axis; sign: 1 | -1 };
    const map: Record<string, StandardView> = {
      'x1': 'right', 'x-1': 'left',
      'y1': 'top', 'y-1': 'bottom',
      'z1': 'front', 'z-1': 'back',
    };
    return map[`${axis}${sign}`] ?? null;
  }

  // ------------------------------------------------------------------ 加载

  async load(buffer: ArrayBuffer, assembly: AssemblyTree): Promise<ConversionStats> {
    if (this.webglFailed) {
      return { partCount: 0, meshCount: 0, triangleCount: 0, vertexCount: 0, materialCount: 0 };
    }
    this.disposeModel();
    this.assembly = assembly;

    const gltf = await new GLTFLoader().parseAsync(buffer, '');

    this.root = gltf.scene as THREE.Group;
    this.scene.add(this.root);

    // 1) nodeId -> GLB 对象（优先 nodeIdToGltf，失败按名称兜底）
    const entries = Object.entries(assembly.nodeIdToGltf);
    for (const [id, idx] of entries) {
      try {
        const obj = (await gltf.parser.getDependency('node', idx)) as THREE.Object3D;
        if (obj) this.nodeObjs.set(id, obj);
      } catch {
        /* 名称兜底 */
      }
    }
    for (const node of Object.values(assembly.index)) {
      if (!this.nodeObjs.has(node.id)) {
        const byName = this.findByName(node.name);
        if (byName) this.nodeObjs.set(node.id, byName);
      }
    }

    // 2) 材质克隆 + 法线补全（修复“模型破损/发黑”与彩虹色两处观感问题）
    let materialCount = 0;
    let meshCount = 0;
    let triangleCount = 0;
    let vertexCount = 0;

    // 零件名映射：装配树 part 节点的名字用于同名零件确定性配色
    const meshPartInfo = new Map<THREE.Mesh, { name: string; index: number }>();
    let partIndex = 0;
    for (const node of Object.values(assembly.index)) {
      if (node.kind !== 'part') continue;
      const obj = this.nodeObjs.get(node.id);
      if (!obj) continue;
      obj.traverse((child) => {
        const m = child as THREE.Mesh;
        if (m.isMesh) meshPartInfo.set(m, { name: node.name, index: partIndex });
      });
      partIndex++;
    }

    const meshRecMap = new Map<THREE.Mesh, MeshRec>();
    this.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      meshCount++;
      const geo = mesh.geometry as THREE.BufferGeometry;
      const pos = geo.getAttribute('position');
      if (pos) vertexCount += pos.count;
      triangleCount += Math.floor((geo.index ? geo.index.count : pos ? pos.count : 0) / 3);
      // 旧版 CAD 生成的 GLB 只有 POSITION：补算法线，否则光照错误、局部看起来“破损”
      if (!geo.getAttribute('normal')) geo.computeVertexNormals();
      const rawMats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshStandardMaterial[];
      const info = meshPartInfo.get(mesh);
      const partName = info?.name || mesh.name || '';
      const partIndex = info?.index ?? meshCount;
      // 同一装配下多个不同网格可能共用一个图号。相同名称和拓扑的零件保持同色。
      const variant = hashString([partName.trim(), pos?.count, geo.index?.count].join(':'));
      const finishes = rawMats.map((m) => {
        const id = gltf.parser.associations.get(m)?.materials;
        const pbr = id == null ? undefined : gltf.parser.json.materials?.[id]?.pbrMetallicRoughness;
        const authoredPbr = pbr?.metallicFactor != null || pbr?.roughnessFactor != null;
        return {
          file: { color: m.color, metalness: m.metalness, roughness: m.roughness },
          metal: metalFinish(m, gltf.asset.generator ?? '', partName, variant, authoredPbr, !!pbr?.baseColorFactor),
        };
      });
      const mats = rawMats.map((m) => {
        const mat = (m as THREE.MeshStandardMaterial).clone();
        mat.clippingPlanes = [];
        // STEP 常有开口壳体/法线不一致：单面渲染在旋转时会“漏光/破洞”，统一双面
        mat.side = THREE.DoubleSide;
        if (!this.materialSet.has(mat)) {
          this.materialSet.add(mat);
          materialCount++;
        }
        return mat;
      });
      mesh.material = mats.length === 1 ? mats[0] : mats;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const rec: MeshRec = {
        mesh,
        materials: mats,
        origOpacity: mats[0]?.opacity ?? 1,
        origTransparent: mats[0]?.transparent ?? false,
        origEmissive: new THREE.Color(mats[0]?.emissive?.getHex() ?? 0),
        origEmissiveIntensity: mats[0]?.emissiveIntensity ?? 1,
        finishes,
        partName,
        partIndex,
      };
      meshRecMap.set(mesh, rec);
      this.allMeshRecs.push(rec);
    });

    // 3) 节点 -> 网格索引（子树聚合）
    for (const [id, obj] of this.nodeObjs) {
      const recs: MeshRec[] = [];
      obj.traverse((child) => {
        const m = child as THREE.Mesh;
        if (!m.isMesh) return;
        const rec = meshRecMap.get(m);
        if (rec) recs.push(rec);
      });
      if (recs.length) this.meshRecs.set(id, recs);
    }
    this.applyColorMode();

    // 4) 默认显隐
    for (const node of Object.values(assembly.index)) {
      const obj = this.nodeObjs.get(node.id);
      if (obj) obj.visible = node.visible;
    }

    // 5) 包围盒 / 中心 / 爆炸数据
    this.modelBox.setFromObject(this.root);
    this.modelBox.getSize(this.modelSize);
    this.modelBox.getCenter(this.assemblyCenter);
    for (const axis of ['x', 'y', 'z'] as Axis[]) {
      this.clip[axis].value = this.assemblyCenter[axis];
    }

    // 叶子零件爆炸条目
    let partCount = 0;
    for (const node of Object.values(assembly.index)) {
      if (node.kind !== 'part') continue;
      const obj = this.nodeObjs.get(node.id);
      if (!obj) continue;
      partCount++;
      const box = new THREE.Box3().setFromObject(obj);
      if (box.isEmpty()) continue;
      const c = box.getCenter(new THREE.Vector3());
      const dir = c.clone().sub(this.assemblyCenter);
      if (dir.lengthSq() < 1e-6) dir.set(partCount % 2 ? 1 : -1, 0, (partCount % 3) - 1).normalize();
      else dir.normalize();
      this.explodeEntries.push({ id: node.id, obj, basePosition: obj.position.clone(), dir });
    }

    this.updateModelEnvironment();
    this.fit();
    return { partCount, meshCount, triangleCount, vertexCount, materialCount };
  }

  private findByName(name: string): THREE.Object3D | null {
    if (!this.root) return null;
    return this.root.getObjectByName(name) ?? null;
  }

  private disposeModel() {
    this.measureHistory=[];this.measureFeatures.clear();
    if (this.root) {
      this.scene.remove(this.root);
      this.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry?.dispose();
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          mats.forEach((mm) => mm?.dispose());
        }
      });
      this.root = null;
    }
    this.nodeObjs.clear();
    this.meshRecs.clear();
    this.allMeshRecs = [];
    this.materialSet.clear();
    this.explodeEntries = [];
    this.selectedId = null;
    this.groundReference = null;
    this.groundPicking = false;
    this.pivotPicking = false;
    this.cb.onGroundChange?.(false, false, this.gridOn);
    this.cancelMeasure();
  }

  // ------------------------------------------------------------------ 视图

  private get camera(): THREE.Camera {
    return this.projection === 'perspective' ? this.persp : this.ortho;
  }

  fit() {
    if (this.modelBox.isEmpty()) return;
    const center = this.modelBox.getCenter(new THREE.Vector3());
    const size = this.modelBox.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 100;
    const dist = (maxDim / 2 / Math.tan(THREE.MathUtils.degToRad(this.persp.fov) / 2)) * 1.5;
    this.target.copy(center);
    const dir = this.persp.position.clone().sub(center);
    if (dir.lengthSq() < 1e-6) dir.set(1, 0.8, 1.2);
    dir.normalize();
    this.persp.position.copy(center).addScaledVector(dir, dist);
    this.persp.up.set(0, 1, 0);
    this.persp.near = Math.max(maxDim / 2000, 0.01);
    this.persp.far = Math.max(maxDim * 200, 2000);
    this.persp.lookAt(this.target);
    this.persp.updateProjectionMatrix();
    this.ortho.position.copy(this.persp.position);
    this.ortho.quaternion.copy(this.persp.quaternion);
    this.ortho.up.copy(this.persp.up);
    this.syncOrthoFrustum(size, dist);
  }

  private syncOrthoFrustum(size: THREE.Vector3, dist: number) {
    const maxDim = Math.max(size.x, size.y, size.z) || 100;
    // 半高需覆盖模型在视口方向上的投影范围，取最大边长 * 0.6
    const halfH = maxDim * 0.6;
    this.ortho.top = halfH;
    this.ortho.bottom = -halfH;
    this.ortho.left = -halfH * (this.persp.aspect || 1);
    this.ortho.right = halfH * (this.persp.aspect || 1);
    this.ortho.near = dist - maxDim * 3 - 10;
    this.ortho.far = dist + maxDim * 3 + 10;
    this.ortho.updateProjectionMatrix();
  }

  setView(v: StandardView) {
    if (this.modelBox.isEmpty()) return;
    const center = this.modelBox.getCenter(new THREE.Vector3());
    const size = this.modelBox.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 100;
    const dist = (maxDim / 2 / Math.tan(THREE.MathUtils.degToRad(this.persp.fov) / 2)) * 1.6;
    const dir = VIEW_DIR[v].clone();
    const toPos = center.clone().addScaledVector(dir, dist);
    const toUp = v === 'bottom' ? new THREE.Vector3(0, -1, 0) : new THREE.Vector3(0, 1, 0);
    this.tween = {
      fromPos: this.camera.position.clone(),
      toPos,
      fromTarget: this.target.clone(),
      toTarget: center,
      fromUp: this.camera.up.clone(),
      toUp,
      t0: performance.now(),
      dur: 450,
    };
  }

  setProjection(p: Projection) {
    if (p === this.projection) return;
    this.projection = p;
    const pos = this.camera.position.clone();
    const target = this.target.clone();
    const quat = this.camera.quaternion.clone();
    const up = this.camera.up.clone();
    if (p === 'orthographic') {
      const size = this.modelBox.getSize(new THREE.Vector3());
      const dist = pos.distanceTo(target);
      this.ortho.position.copy(pos);
      this.ortho.quaternion.copy(quat);
      this.ortho.up.copy(up);
      this.syncOrthoFrustum(size, dist);
      this.ortho.lookAt(target);
    } else {
      this.persp.position.copy(pos);
      this.persp.quaternion.copy(quat);
      this.persp.up.copy(up);
      this.persp.lookAt(target);
    }
    this.target.copy(target);
  }

  setBackground(bg: BgKey) {
    this.bg = bg;
    this.renderer.setClearColor(BG_COLORS[bg], 1);
  }

  getBackground() {
    return this.bg;
  }

  async setFullscreen(on: boolean) {
    const el = this.container as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void>;
    };
    const doc = document as Document & { webkitExitFullscreen?: () => Promise<void>; webkitFullscreenElement?: Element | null };
    if (on) {
      if (el.requestFullscreen) await el.requestFullscreen();
      else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
    } else {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
    }
  }

  // ------------------------------------------------------------------ 装配树

  showAll() {
    for (const obj of this.nodeObjs.values()) obj.visible = true;
    if (this.assembly) {
      for (const node of Object.values(this.assembly.index)) node.visible = true;
    }
  }

  setNodeVisible(id: string, visible: boolean) {
    const obj = this.nodeObjs.get(id);
    if (obj) obj.visible = visible;
    if (this.assembly?.index[id]) this.assembly.index[id].visible = visible;
  }

  isolate(id: string | null) {
    if (!id) {
      this.showAll();
      return;
    }
    // 仅显示 id 的子树，其余隐藏（three.js 中父节点 visible=false 会连带隐藏全部子节点，
    // 因此必须同时保留从根到 id 的祖先链）
    const keep = new Set<string>();
    const node = this.assembly?.index[id];
    const walk = (n: AssemblyNode) => {
      keep.add(n.id);
      n.children.forEach(walk);
    };
    // 从根递归找 id，沿途祖先全部保留
    const keepAncestors = (root: AssemblyNode, target: string, path: string[]): boolean => {
      path.push(root.id);
      if (root.id === target) {
        path.forEach((p) => keep.add(p));
        return true;
      }
      for (const c of root.children) {
        if (keepAncestors(c, target, path)) return true;
      }
      path.pop();
      return false;
    };
    if (node && this.assembly) keepAncestors(this.assembly.root, id, []);
    if (node) walk(node);
    for (const [nid, obj] of this.nodeObjs) obj.visible = keep.has(nid);
    if (this.assembly) {
      for (const n of Object.values(this.assembly.index)) n.visible = keep.has(n.id);
    }
  }

  setNodeOpacity(id: string, opacity: number) {
    const recs = this.meshRecs.get(id);
    if (!recs) return;
    for (const rec of recs) {
      for (const mat of rec.materials) {
        mat.transparent = opacity < 1;
        mat.opacity = opacity;
        mat.depthWrite = opacity >= 1;
      }
    }
  }

  setNodeHighlight(id: string | null) {
    if (this.selectedId && this.selectedId !== id) {
      for (const rec of this.meshRecs.get(this.selectedId) ?? []) {
        for (const mat of rec.materials) {
          if (!mat.emissive) continue;
          mat.emissive.copy(rec.origEmissive);
          mat.emissiveIntensity = rec.origEmissiveIntensity;
        }
      }
    }
    this.selectedId = id;
    if (!id) return;
    for (const rec of this.meshRecs.get(id) ?? []) {
      for (const mat of rec.materials) {
        if (!mat.emissive) continue;
        mat.emissive.setHex(0x2b6cff);
        mat.emissiveIntensity = 0.35;
      }
    }
  }

  // ------------------------------------------------------------------ 剖切

  setClip(axis: Axis, enabled: boolean, reverse: boolean, value?: number) {
    const cfg = this.clip[axis];
    cfg.enabled = enabled;
    cfg.reverse = reverse;
    if (value !== undefined) cfg.value = value;
    cfg.plane.normal.copy(AXIS_VEC[axis]).multiplyScalar(reverse ? -1 : 1);
    cfg.plane.constant = reverse ? cfg.value : -cfg.value;
    this.syncClipping();
  }

  getClipState(axis: Axis): EngineClipState {
    const c = this.clip[axis];
    return { enabled: c.enabled, reverse: c.reverse, value: c.value };
  }

  private activePlanes(): THREE.Plane[] {
    return (['x', 'y', 'z'] as Axis[]).filter((a) => this.clip[a].enabled).map((a) => this.clip[a].plane);
  }

  private syncClipping() {
    const planes = this.activePlanes();
    for (const mat of this.materialSet) {
      mat.clippingPlanes = planes;
    }
  }

  // ------------------------------------------------------------------ 测量

  getMeasurementState(): MeasurementState {
    return { mode: this.measureMode, pointCount: this.measurePoints.length,
      resultCount: this.measureResultCount, result: this.measureResult ? { ...this.measureResult } : null,
      message: this.measureMessage, complete: this.measureComplete,
      engineering: { settings: { ...this.measureSettings }, rows: this.measureRows.map(r=>({...r})),
        selections: this.measureMode==='entities' ? this.measureEntities.map(e=>({id:e.id,label:e.label,kind:e.kind})) : this.measurePoints.map((p,i)=>({id:String(i),label:(this.measureMode==='angle'&&i===0?'角顶点':'选点 '+(i+1))+' · '+p.toArray().map(v=>formatMeasureRow({label:'',value:v,dimension:'length'},this.measureSettings)).join(', ')+' '+this.measureSettings.unit,kind:'point'})),
        history: this.measureHistory.map(({id,mode,title,rows})=>({id,mode,title,rows:rows.map(r=>({...r}))})) } };
  }
  clearMeasureHover(){
    for(const child of [...this.measureHover.children]){const m=child as THREE.Mesh;m.geometry?.dispose();for(const mat of Array.isArray(m.material)?m.material:[m.material])mat?.dispose();this.measureHover.remove(child);}
  }
  private pickMeasureSurface(clientX:number,clientY:number){
    const hit=this.pickSurface(clientX,clientY);if(hit)return hit;
    // 边界正好落在背景一侧时也允许像素容差拾取；任意表面点不扩大拾取范围。
    if(this.measureMode==='entities'&&this.measureSettings.filter==='point')return null;
    if(this.measureMode!=='entities'&&!this.measureSettings.snap)return null;
    for(const radius of [4,8])for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[1,-1],[-1,1],[1,1]]){
      const nearby=this.pickSurface(clientX+dx*radius,clientY+dy*radius);if(nearby)return nearby;
    }
    return null;
  }
  previewMeasure(clientX:number,clientY:number){
    if(!this.measuring||this.measureMode!=='entities'||!this.measureSettings.showGraphics)return;
    const now=performance.now();if(now-this.measureHoverAt<180)return;this.measureHoverAt=now;
    this.clearMeasureHover();const hit=this.pickMeasureSurface(clientX,clientY);if(!hit)return;
    const e=this.measureFeatures.pick(hit,this.camera,this.renderer.domElement.getBoundingClientRect(),clientX,clientY,this.measureSettings.filter).entity;if(!e)return;
    let marker:THREE.Object3D;
    if(e.kind==='point'){marker=new THREE.Mesh(new THREE.SphereGeometry(Math.max(this.modelSize.length()*.003,.01),10,10),new THREE.MeshBasicMaterial({color:0xf7a123,depthTest:false,transparent:true,opacity:.65}));marker.position.copy(e.point);}
    else{const geometry=new THREE.BufferGeometry().setFromPoints(e.vertices),material=new THREE.LineBasicMaterial({color:0xf7a123,depthTest:false,transparent:true,opacity:.8});marker=e.kind==='plane'?new THREE.LineSegments(geometry,material):new THREE.Line(geometry,material);}
    marker.renderOrder=8;this.measureHover.add(marker);
  }
  private emitMeasurement() { this.cb.onMeasureChange?.(this.measuring, this.measureResultCount, this.getMeasurementState()); }
  startMeasure(mode: MeasureMode = 'entities') {
    this.setGroundPickMode(false); this.pivotPicking=false; this.measuring=true; this.measureMode=mode;
    this.measureGroup.visible=this.measureSettings.showGraphics; this.clearMeasure();
  }
  cancelMeasure() { this.measuring=false; this.clearMeasure(); this.measureGroup.visible=false; }
  clearMeasure() {
    this.clearMeasureHover();
    this.clearMeasureDrawings(); this.measurePoints=[]; this.measureEntities=[]; this.measureRows=[];
    this.measureResult=null; this.measureResultCount=0; this.measureMessage=''; this.measureComplete=false; this.emitMeasurement();
  }
  setMeasureSettings(patch: Partial<MeasureSettings>) {
    const next={...this.measureSettings,...patch};
    if(!['mm','cm','m','in'].includes(next.unit)||!['auto','vertex','edge','face','point'].includes(next.filter)||!['none','xy','xz','yz'].includes(next.projection))return;
    next.precision=Number.isFinite(next.precision)?Math.max(0,Math.min(6,Math.round(next.precision))):3;
    this.clearMeasureHover();
    this.measureSettings=next; this.measureGroup.visible=this.measuring&&next.showGraphics;
    this.evaluateMeasurement(); this.emitMeasurement();
  }
  removeMeasureSelection(id:string) {
    if(this.measureMode==='entities')this.measureEntities=this.measureEntities.filter(e=>e.id!==id);
    else {const index=Number(id);if(Number.isInteger(index)&&index>=0&&index<this.measurePoints.length)this.measurePoints.splice(index,1);this.measureComplete=false;}
    this.measureMessage='';this.evaluateMeasurement();this.emitMeasurement();
  }
  clearMeasureHistory(){this.measureHistory=[];this.emitMeasurement();}
  restoreMeasureHistory(id:number){
    const h=this.measureHistory.find(h=>h.id===id);if(!h)return;
    this.setGroundPickMode(false);this.pivotPicking=false;this.measuring=true;this.measureMode=h.mode;
    this.measurePoints=h.points.map(p=>p.clone());this.measureEntities=[...h.entities];this.measureComplete=h.complete;
    this.measureGroup.visible=this.measureSettings.showGraphics;this.evaluateMeasurement();this.emitMeasurement();
  }
  private rememberMeasurement(){
    if(!this.measureRows.length)return;
    const names:Record<MeasureMode,string>={entities:'几何对象',distance:'点到点',diameter:'三点定圆',perimeter:'闭合周长',angle:'三点角度'};
    this.measureHistory.unshift({id:++this.measureHistoryId,mode:this.measureMode,title:names[this.measureMode],rows:this.measureRows.map(r=>({...r})),points:this.measurePoints.map(p=>p.clone()),entities:[...this.measureEntities],complete:this.measureComplete});
    this.measureHistory.length=Math.min(20,this.measureHistory.length);
  }
  private clearMeasureDrawings() {
    for (const child of [...this.measureGroup.children]) {
      const drawable=child as THREE.Mesh;
      if(!(child as THREE.Sprite).isSprite)drawable.geometry?.dispose();
      const material=drawable.material;
      for(const mat of Array.isArray(material)?material:material?[material]:[]){(mat as THREE.SpriteMaterial).map?.dispose();mat.dispose();}
      this.measureGroup.remove(child);
    }
  }
  /** 每个对象最多六选，重复点击切换取消；拒绝将整个零件包围盒当作真实尺寸。 */
  private addMeasureEntity(entity:MeasureEntity){
    const i=this.measureEntities.findIndex(e=>e.id===entity.id);
    if(i>=0)this.measureEntities.splice(i,1);
    else if(this.measureEntities.length>=6){this.measureMessage='最多选择六个对象；请移除对象或清空选择。';this.emitMeasurement();return;}
    else this.measureEntities.push(entity);
    this.measureMessage='';this.evaluateMeasurement();this.rememberMeasurement();this.emitMeasurement();
  }
  private evaluateMeasurement(){
    this.clearMeasureDrawings();this.measureRows=[];this.measureResult=null;this.measureResultCount=0;
    const row=(label:string,value:number,dimension:'length'|'angle'='length'):MeasureRow=>({label,value,dimension});
    if(this.measureMode==='entities'){
      for(const entity of this.measureEntities){
        if(entity.kind==='plane'){
          const line=new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(entity.vertices),new THREE.LineBasicMaterial({color:0xf19c20,depthTest:false}));line.renderOrder=9;this.measureGroup.add(line);
        }else if(entity.kind==='point')this.addMarker(entity.point);else this.drawMeasurePath(entity.vertices);
      }
      const measured=measureEntities(this.measureEntities,this.measureSettings);this.measureRows=measured.rows;this.measureMessage=measured.note;
      if(measured.connector)this.drawMeasurePath(measured.connector);
    }else{
      this.measurePoints.forEach(p=>this.addMarker(p));
      if(this.measureMode==='distance'){
        if(this.measurePoints.length>1){this.drawMeasurePath(this.measurePoints);const ps=this.measurePoints.slice(-2);this.measureRows=distanceRows(ps[0],ps[1],this.measureSettings);this.measureResultCount=this.measurePoints.length-1;}
        else if(this.measurePoints[0])this.measureRows=pointRows(this.measurePoints[0]);
      }else if(this.measureMode==='perimeter'){
        if(this.measurePoints.length>1)this.drawMeasurePath(this.measureComplete?[...this.measurePoints,this.measurePoints[0]]:this.measurePoints);
        if(this.measureComplete){const value=closedPolylinePerimeter(this.measurePoints);if(value!==null)this.measureRows=[row('闭合周长',value)];}
      }else if(this.measureMode==='diameter'){
        if(this.measurePoints.length===3){const c=circleThroughThreePoints(...this.measurePoints as [THREE.Vector3,THREE.Vector3,THREE.Vector3]);
          if(c){const x=this.measurePoints[0].clone().sub(c.center).normalize(),y=c.normal.clone().cross(x).normalize();this.drawMeasurePath(Array.from({length:129},(_,i)=>c.center.clone().addScaledVector(x,c.radius*Math.cos(i*Math.PI/64)).addScaledVector(y,c.radius*Math.sin(i*Math.PI/64))));this.drawMeasurePath([c.center.clone().addScaledVector(x,-c.radius),c.center.clone().addScaledVector(x,c.radius)]);this.measureRows=[row('直径',c.diameter),row('半径',c.radius),row('圆周长',c.circumference)];if(this.measureSettings.showXYZ)this.measureRows.push(...pointRows(c.center,'圆心 '));this.measureResult={mode:'diameter',value:c.diameter,diameter:c.diameter,circumference:c.circumference};}}
      }else if(this.measureMode==='angle'){
        if(this.measurePoints.length>1)this.drawMeasurePath([this.measurePoints[1],this.measurePoints[0],...(this.measurePoints[2]?[this.measurePoints[2]]:[])]);
        if(this.measurePoints.length===3){const value=angleAtVertex(...this.measurePoints as [THREE.Vector3,THREE.Vector3,THREE.Vector3]);if(value!==null)this.measureRows=[row('夹角',value,'angle')];}
      }
    }
    if(this.measureRows.length){
      if(!this.measureResult)this.measureResult={mode:this.measureMode,value:this.measureRows[0].value};
      if(!this.measureResultCount)this.measureResultCount=1;
      const anchor=this.measureMode==='entities'?this.measureEntities[this.measureEntities.length-1]?.point:this.measurePoints[this.measurePoints.length-1];
      if(anchor){const r=this.measureRows[0];this.addMeasureLabel(r.label+' '+formatMeasureRow(r,this.measureSettings)+' '+rowUnit(r,this.measureSettings.unit),anchor);}
    }
  }

  /** 下一次点击模型表面设置旋转中心。各拾取工具互斥。 */
  setPivotPickMode(on: boolean) {
    if (on) { this.cancelMeasure(); this.setGroundPickMode(false); }
    this.pivotPicking = on;
  }

  resetPivotToModelCenter() {
    if (this.modelBox.isEmpty()) return;
    this.moveTargetTo(this.modelBox.getCenter(new THREE.Vector3()));
    this.cb.onPivotChange?.(true);
  }

  private moveTargetTo(p: THREE.Vector3) {
    this.tween = null;
    const delta = p.clone().sub(this.target);
    this.target.copy(p);
    this.persp.position.add(delta);
    this.ortho.position.add(delta);
    this.persp.lookAt(this.target);
    this.ortho.lookAt(this.target);
    if (this.keyLight) {
      this.keyLight.target.position.copy(this.target);
      this.keyLight.target.updateMatrixWorld();
    }
  }

  private pickSurface(clientX: number, clientY: number): THREE.Intersection | null {
    if (!this.root) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
    if (Math.abs(nx) > 1 || Math.abs(ny) > 1) return null;
    this.root.updateWorldMatrix(true, true);
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const hits = this.raycaster.intersectObjects(this.root.children, true);
    return hits.find((hit) => {
      for (let obj: THREE.Object3D | null = hit.object; obj; obj = obj.parent) if (!obj.visible) return false;
      return Object.values(this.clip).every((clip) => !clip.enabled || clip.plane.distanceToPoint(hit.point) >= -1e-6);
    }) ?? null;
  }

  pick(clientX: number, clientY: number): THREE.Vector3 | null {
    return this.pickSurface(clientX, clientY)?.point.clone() ?? null;
  }

  handleCanvasClick(clientX: number, clientY: number) {
    this.clearMeasureHover();
    if (this.groundPicking) {
      const hit = this.pickSurface(clientX, clientY);
      if (!hit?.face) return;
      const matrix = hit.object.matrixWorld.clone();
      const instance = hit.object as THREE.InstancedMesh;
      if (instance.isInstancedMesh && hit.instanceId !== undefined) {
        const local = new THREE.Matrix4(); instance.getMatrixAt(hit.instanceId, local); matrix.multiply(local);
      }
      const normal = hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(matrix));
      this.setGroundReference(hit.point, normal);
      return;
    }
    if (this.pivotPicking) {
      const p = this.pick(clientX, clientY);
      if (!p) return;
      this.moveTargetTo(p);
      this.pivotPicking = false;
      this.cb.onPivotChange?.(true);
      return;
    }
    if (!this.measuring) return;
    const hit=this.pickMeasureSurface(clientX,clientY);if(!hit){if(this.measureMode==='entities')this.clearMeasure();return;}
    const filter=this.measureMode==='entities'?this.measureSettings.filter:(this.measureSettings.snap?'vertex':'point');
    const picked=this.measureFeatures.pick(hit,this.camera,this.renderer.domElement.getBoundingClientRect(),clientX,clientY,filter);
    if(this.measureMode==='entities'){
      if(picked.entity)this.addMeasureEntity(picked.entity);
      else {this.measureMessage=picked.message??'未识别到可测量对象';this.emitMeasurement();}
    }else this.addMeasurePoint(picked.entity?.kind==='point'?picked.entity.point:hit.point);
    if(picked.message&&this.measureMode==='entities'){this.measureMessage=picked.message;this.emitMeasurement();}
  }

  /** 手动点选保留连续距离/闭合周长/三点定圆，同时支持三点角度。 */
  addMeasurePoint(point:THREE.Vector3){
    if(!this.measuring||this.measureMode==='entities'||!point.toArray().every(Number.isFinite))return;
    if(this.measureComplete&&this.measureMode!=='distance')this.clearMeasure();
    const epsilon=Math.max(this.modelSize.length()*1e-9,1e-8);
    const duplicateCandidates=this.measureMode==='distance'?this.measurePoints.slice(-1):this.measurePoints;
    if(duplicateCandidates.some(p=>p.distanceTo(point)<=epsilon)){this.measureMessage='请选取不同的点';this.emitMeasurement();return;}
    if(this.measurePoints.length>=256){this.measureMessage='最多选择 256 个点，请清空或闭合计算';this.emitMeasurement();return;}
    this.measurePoints.push(point.clone());this.measureMessage='';
    if(this.measureMode==='diameter'&&this.measurePoints.length===3&&!circleThroughThreePoints(...this.measurePoints as [THREE.Vector3,THREE.Vector3,THREE.Vector3])){this.measurePoints.pop();this.measureMessage='三点接近共线，无法定圆；请重新选择第三点';this.emitMeasurement();return;}
    this.measureComplete=(this.measureMode==='diameter'||this.measureMode==='angle')&&this.measurePoints.length===3;
    this.evaluateMeasurement();
    if(this.measureComplete||(this.measureMode==='distance'&&this.measurePoints.length>=2))this.rememberMeasurement();
    this.emitMeasurement();
  }
  finishPerimeter(){
    if(!this.measuring||this.measureMode!=='perimeter'||this.measureComplete)return;
    if(closedPolylinePerimeter(this.measurePoints)===null){this.measureMessage='请选择至少三个不共线的不同点再闭合';this.emitMeasurement();return;}
    this.measureComplete=true;this.measureMessage='';this.evaluateMeasurement();this.rememberMeasurement();this.emitMeasurement();
  }
  undoMeasurePoint(){
    if(this.measureMode==='entities'){const e=this.measureEntities[this.measureEntities.length-1];if(e)this.removeMeasureSelection(e.id);return;}
    if(!this.measuring||!this.measurePoints.length)return;
    this.measurePoints.pop();this.measureComplete=false;this.measureMessage='';this.evaluateMeasurement();this.emitMeasurement();
  }

  private addMarker(p: THREE.Vector3) {
    const size = Math.max(this.modelSize.length() * 0.003, 0.01);
    const m = new THREE.Mesh(new THREE.SphereGeometry(size, 12, 12), new THREE.MeshBasicMaterial({ color: 0x1d70b8, depthTest: false }));
    m.position.copy(p); m.renderOrder = 10; this.measureGroup.add(m);
  }

  private drawMeasurePath(points: THREE.Vector3[]) {
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color: 0x1d70b8, depthTest: false }));
    line.renderOrder = 9; this.measureGroup.add(line);
  }

  private addMeasureLabel(text: string, position: THREE.Vector3) {
    const sprite = this.makeTextSprite(text);
    const size = Math.max(this.modelSize.length() * 0.025, 1);
    const image = sprite.material.map?.image as { width: number; height: number } | undefined;
    sprite.scale.set(size * (image ? image.width / image.height : 3), size, 1);
    sprite.position.copy(position); sprite.renderOrder = 11; this.measureGroup.add(sprite);
  }

  private makeTextSprite(text: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    const font = '28px "Microsoft YaHei", sans-serif';
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(text).width) + 28;
    const h = 48;
    canvas.width = w * 2;
    canvas.height = h * 2;
    const ctx2 = canvas.getContext('2d')!;
    ctx2.scale(2, 2);
    ctx2.fillStyle = 'rgba(255,255,255,0.92)';
    ctx2.strokeStyle = '#1D70B8';
    ctx2.lineWidth = 1.5;
    ctx2.beginPath();
    ctx2.roundRect(0.5, 0.5, w - 1, h - 1, 8);
    ctx2.fill();
    ctx2.stroke();
    ctx2.font = font;
    ctx2.fillStyle = '#1A2233';
    ctx2.fillText(text, 14, 33);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  }

  // ------------------------------------------------------------------ 爆炸

  setExplode(factor: number) {
    if(this.measuring)this.clearMeasure();
    const f = THREE.MathUtils.clamp(factor, 0, 1);
    const spread = this.modelSize.length() * 0.45;
    for (const e of this.explodeEntries) {
      e.obj.position.copy(e.basePosition).addScaledVector(e.dir, f * spread);
    }
  }

  resetExplode() {
    if(this.measuring)this.clearMeasure();
    for (const e of this.explodeEntries) e.obj.position.copy(e.basePosition);
  }

  // ------------------------------------------------------------------ 包围盒 / 截图

  getBBox(): Box3 | null {
    if (this.modelBox.isEmpty()) return null;
    const min = this.modelBox.min;
    const max = this.modelBox.max;
    return {
      min: { x: min.x, y: min.y, z: min.z },
      max: { x: max.x, y: max.y, z: max.z },
      size: { x: this.modelSize.x, y: this.modelSize.y, z: this.modelSize.z },
    };
  }

  async captureImage(width?: number, height?: number): Promise<string> {
    const prevSize = new THREE.Vector2();
    this.renderer.getSize(prevSize);
    const prevPR = this.renderer.getPixelRatio();
    if (width && height) {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(width, height, false);
      this.persp.aspect = width / height;
      this.persp.updateProjectionMatrix();
    }
    this.renderer.render(this.scene, this.camera);
    const url = this.renderer.domElement.toDataURL('image/png');
    if (width && height) {
      this.renderer.setPixelRatio(prevPR);
      this.renderer.setSize(prevSize.x, prevSize.y, false);
      this.persp.aspect = prevSize.x / prevSize.y;
      this.persp.updateProjectionMatrix();
    }
    return url;
  }

  // ------------------------------------------------------------------ 主循环

  private resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) {
      this.lastW = 0;
      this.lastH = 0;
      return;
    }
    this.renderer.setSize(w, h, false);
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    // 正交相机随宽高比同步左右边界
    const halfH = (this.ortho.top - this.ortho.bottom) / 2 || 100;
    this.ortho.left = -halfH * (w / h);
    this.ortho.right = halfH * (w / h);
    this.ortho.updateProjectionMatrix();
    this.lastW = w;
    this.lastH = h;
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);

    const cw = this.container.clientWidth;
    const ch = this.container.clientHeight;
    // 自愈合：容器尺寸（含 0→有高度、flex 重排、全屏切换）与上次生效不一致时重新对齐。
    if ((cw || ch) && (cw !== this.lastW || ch !== this.lastH)) this.resize();

    // 视图过渡
    if (this.tween) {
      const k = Math.min((performance.now() - this.tween.t0) / this.tween.dur, 1);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; // easeInOut
      this.camera.position.lerpVectors(this.tween.fromPos, this.tween.toPos, e);
      this.target.lerpVectors(this.tween.fromTarget, this.tween.toTarget, e);
      this.camera.up.lerpVectors(this.tween.fromUp, this.tween.toUp, e).normalize();
      this.camera.lookAt(this.target);
      if (k >= 1) this.tween = null;
    }
    // 自动旋转（自实现：不依赖 OrbitControls 的极角球坐标，翻滚后依然连续）
    if (this.autoRotate && !this.measuring && !this.groundPicking && !this.pivotPicking) this.spinCamera(performance.now());
    else this.spinLast = 0;

    // 主画面（先还原完整视口，避免上一帧 gizmo 小视口残留）
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, cw, ch);
    this.renderer.autoClear = true;
    this.renderer.render(this.scene, this.camera);

    // Gizmo（右上角独立小视口）
    this.renderer.autoClear = false;
    const size = this.gizmoSize;
    this.renderer.setScissorTest(true);
    this.renderer.setViewport(cw - size - 12, ch - size - 12, size, size);
    this.renderer.setScissor(cw - size - 12, ch - size - 12, size, size);
    this.renderer.clearDepth();
    const dir = this.camera.position.clone().sub(this.target);
    this.gizmoCamera.position.copy(dir.normalize().multiplyScalar(2));
    this.gizmoCamera.up.copy(this.camera.up);
    this.gizmoCamera.lookAt(0, 0, 0);
    this.renderer.render(this.gizmoScene, this.gizmoCamera);
    this.renderer.setScissorTest(false);

    // 更新 Gizmo 中文标签位置
    for (const l of this.gizmoLabels) {
      const n = AXIS_VEC[l.axis].clone().multiplyScalar(l.sign);
      const facing = n.clone().dot(this.gizmoCamera.position.clone().normalize());
      const ndc = n.clone().project(this.gizmoCamera);
      const x = (ndc.x * 0.5 + 0.5) * size;
      const y = (-ndc.y * 0.5 + 0.5) * size;
      l.el.style.opacity = facing > 0.05 ? '1' : '0';
      l.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    }
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObs?.disconnect();
    document.removeEventListener('fullscreenchange', this.onFullscreenChange);
    if (this.webglFailed) return;
    this.detachControls?.();
    this.detachControls = null;
    this.disposeModel();
    if (this.shadowFloor) {
      this.scene.remove(this.shadowFloor);
      this.shadowFloor.geometry.dispose();
      (this.shadowFloor.material as THREE.Material).dispose();
      this.shadowFloor = null;
    }
    if (this.gridHelper) {
      this.scene.remove(this.gridHelper);
      this.gridHelper.geometry.dispose();
      (this.gridHelper.material as THREE.Material).dispose();
      this.gridHelper = null;
    }
    this.envRT?.dispose();
    this.envRT = null;
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
