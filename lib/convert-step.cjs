'use strict';
/**
 * 服务器端 STEP/IGES/BREP → GLB 转换（Node + OCCT WASM）
 * 用法：node convert-step.cjs <输入文件> <输出.glb>
 * 成功：stdout 输出 JSON {"ok":true,"glbBytes":N,"meshes":N}
 * 失败：stdout 输出 JSON {"ok":false,"error":"..."}，退出码 1
 *
 * 由 web-admin 的模型上传接口在后台子进程里调用（一次只跑一个，避免撑爆内存）。
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

/** 超过该大小的 STEP 自动走服务器原生 OCCT（64 位，避免 wasm 2GB 限制）
 *  可用 lib/convert.config.json 的 nativeLimitMB 或环境变量 PBOOK_NATIVE_LIMIT_MB 调整；
 *  Windows 本机没有原生转换器，调大后 150~400MB 的 STEP 会走 WASM 转换。 */
const LIMIT_MB = (() => {
  const env = Number(process.env.PBOOK_NATIVE_LIMIT_MB);
  if (Number.isFinite(env) && env > 0) return env;
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'convert.config.json'), 'utf8'));
    const n = Number(cfg.nativeLimitMB);
    if (Number.isFinite(n) && n > 0) return n;
  } catch { /* 没有配置文件就用默认值 */ }
  return 150;
})();
const NATIVE_LIMIT = LIMIT_MB * 1024 * 1024;
const FORCE_NATIVE = process.env.PBOOK_NATIVE_FORCE === '1';
const NATIVE_PYTHON = process.env.PBOOK_NATIVE_PYTHON || '';
const NATIVE_SCRIPT = path.join(__dirname, 'convert-step-native.py');

const OCCT_DIR = path.dirname(require.resolve('occt-import-js'));
const inFile = process.argv[2];
const outFile = process.argv[3];

function emit(obj) {
  try { process.stdout.write(JSON.stringify(obj)); } catch (e) { /* ignore */ }
}

/* 产品书配色：STEP 通常不带外观颜色，桌面端会按零件分配配色；网页转换保持一致，
   否则整机渲染成灰白，看起来像“缺零件”。 */
const PART_COLORS = [
  [0.80, 0.12, 0.12], [0.12, 0.30, 0.80], [0.20, 0.62, 0.34], [0.90, 0.62, 0.10],
  [0.55, 0.25, 0.75], [0.10, 0.62, 0.66], [0.90, 0.45, 0.15], [0.45, 0.52, 0.60],
  [0.35, 0.25, 0.55], [0.20, 0.45, 0.30], [0.75, 0.25, 0.45], [0.30, 0.35, 0.75],
];

function asFloat32(arr) {
  if (!arr) return null;
  return (arr instanceof Float32Array) ? arr : new Float32Array(arr);
}
function asUint32(arr) {
  if (!arr) return null;
  if (arr instanceof Uint32Array) return arr;
  if (arr instanceof Uint16Array) return new Uint32Array(arr);
  return new Uint32Array(arr);
}

/**
 * 服务器原生 OCCT 转换（pythonocc-core 7.7.2）：超大 STEP 时调用。
 * Python 只负责读取/三角化/导出顶点索引，GLB 仍由本文件的 buildGlb 打包（与 wasm 路径一致）。
 */
function convertNativeMeshes(inputs) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-native-'));
  try {
    const args = [NATIVE_SCRIPT, tmp, ...inputs];
    const r = spawnSync(NATIVE_PYTHON, args, {
      /* 默认 120 分钟；PBOOK_NATIVE_TIMEOUT_MS=0 表示不限时（重试任务用） */
      timeout: (() => {
        const raw = process.env.PBOOK_NATIVE_TIMEOUT_MS;
        const n = (raw !== undefined && raw !== '') ? Number(raw) : NaN;
        if (Number.isFinite(n)) return n > 0 ? n : undefined;
        return 120 * 60 * 1000;
      })(),
      maxBuffer: 8 * 1024 * 1024,
      encoding: 'utf8',
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
    });
    if (r.error) throw new Error('原生转换进程启动失败：' + r.error.message);
    if (r.status !== 0) {
      const tail = String((r.stderr || '') + '\n' + (r.stdout || '')).trim().slice(-1200);
      throw new Error('原生转换失败（退出码 ' + r.status + '）：' + tail);
    }
    const metaPath = path.join(tmp, 'parts.json');
    const binPath = path.join(tmp, 'parts.bin');
    if (!fs.existsSync(metaPath) || !fs.existsSync(binPath)) throw new Error('原生转换未生成 parts 文件');
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    const bin = fs.readFileSync(binPath);
    const meshes = (meta.parts || []).map((p) => {
      const pos = new Float32Array(bin.buffer, bin.byteOffset + p.positionOffset, p.vertexCount * 3);
      const idx = new Uint32Array(bin.buffer, bin.byteOffset + p.indexOffset, p.indexCount);
      return { name: p.name, attributes: { position: { array: pos } }, index: { array: idx } };
    });
    return { meshes, engine: 'native-occt-7.7.2', meta };
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

/** 把 occt-import-js 的 meshes 打包成单文件 GLB（glTF 2.0）
 *  hierarchy: 可选；occt 返回的装配结构树（节点 {name, children:[], meshes:[meshIndex]}），
 *  有层级时按装配树生成嵌套节点，无层级时退回平铺。 */
function buildGlb(meshes, hierarchy) {
  const chunks = [];
  let cursor = 0;
  const bufferViews = [];
  const accessors = [];
  const gltfMeshes = [];
  const nodes = [];
  const materials = [];

  function align4() {
    const pad = (4 - (cursor % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); cursor += pad; }
  }
  function pushBytes(bytes, target) {
    align4();
    const off = cursor;
    bufferViews.push({ buffer: 0, byteOffset: off, byteLength: bytes.byteLength, target });
    chunks.push(bytes);
    cursor += bytes.byteLength;
    return bufferViews.length - 1;
  }

  materials.push({
    name: '默认材质',
    doubleSided: true,
    pbrMetallicRoughness: { baseColorFactor: [0.72, 0.75, 0.80, 1], metallicFactor: 0.15, roughnessFactor: 0.55 },
  });

  let used = 0;
  for (let i = 0; i < (meshes || []).length; i++) {
    const m = meshes[i] || {};
    const pos = asFloat32(m.attributes && m.attributes.position && m.attributes.position.array);
    if (!pos || pos.length < 9) continue;
    let nor = asFloat32(m.attributes && m.attributes.normal && m.attributes.normal.array);
    if (nor && nor.length !== pos.length) nor = null;
    const idx = asUint32(m.index && m.index.array);

    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < pos.length; v += 3) {
      for (let k = 0; k < 3; k++) {
        const val = pos[v + k];
        if (val < min[k]) min[k] = val;
        if (val > max[k]) max[k] = val;
      }
    }
    if (!Number.isFinite(min[0])) continue;

    const posBytes = new Uint8Array(pos.buffer.slice(pos.byteOffset, pos.byteOffset + pos.byteLength));
    const posView = pushBytes(posBytes, 34962);
    const posAcc = accessors.length;
    accessors.push({ bufferView: posView, byteOffset: 0, componentType: 5126, count: pos.length / 3, type: 'VEC3', min, max });

    const attrs = { POSITION: posAcc };
    if (nor) {
      const norBytes = new Uint8Array(nor.buffer.slice(nor.byteOffset, nor.byteOffset + nor.byteLength));
      const norView = pushBytes(norBytes, 34962);
      const norAcc = accessors.length;
      accessors.push({ bufferView: norView, byteOffset: 0, componentType: 5126, count: nor.length / 3, type: 'VEC3' });
      attrs.NORMAL = norAcc;
    }

    const primitive = { attributes: attrs, material: 0 };
    if (idx && idx.length) {
      const useShort = (pos.length / 3) < 65536;
      const idxTyped = useShort ? new Uint16Array(idx) : idx;
      const idxBytes = new Uint8Array(idxTyped.buffer.slice(idxTyped.byteOffset, idxTyped.byteOffset + idxTyped.byteLength));
      const idxView = pushBytes(idxBytes, 34963);
      const idxAcc = accessors.length;
      accessors.push({ bufferView: idxView, byteOffset: 0, componentType: useShort ? 5123 : 5125, count: idxTyped.length, type: 'SCALAR' });
      primitive.indices = idxAcc;
    }

    // OCCT 提供的零件色优先，标记来源以区分旧文件中的循环色。
    const hasColor = Array.isArray(m.color) && m.color.length >= 3 &&
      m.color.slice(0, 3).every(function (c) { return Number.isFinite(c) && c >= 0 && c <= 1; });
    const color = hasColor ? m.color : PART_COLORS[used % PART_COLORS.length];
    const matIndex = materials.length;
    materials.push({
      name: '材质' + (materials.length + 1),
      extras: hasColor ? { pbCadColor: true } : undefined,
      doubleSided: true,
      pbrMetallicRoughness: { baseColorFactor: [color[0], color[1], color[2], 1], metallicFactor: 0.15, roughnessFactor: 0.55 },
    });
    primitive.material = matIndex;
    gltfMeshes.push({ name: m.name || ('mesh_' + (gltfMeshes.length + 1)), primitives: [primitive] });
    used++;
  }
  if (!used) throw new Error('模型没有可用的三角网格（可能是空装配或仅曲线）');

  let sceneRoots;
  if (Array.isArray(hierarchy) && hierarchy.length) {
    /* 按 STEP 装配树生成嵌套节点：装配 → 子装配 → 零件，节点名沿用 PRODUCT 名 */
    const addNode = (t) => {
      const idx = nodes.length;
      nodes.push({});
      const kids = [];
      const children = (t && Array.isArray(t.children)) ? t.children : [];
      for (const c of children) kids.push(addNode(c));
      const mids = (t && Array.isArray(t.meshes)) ? t.meshes.filter((mi) => mi >= 0 && mi < gltfMeshes.length) : [];
      if (mids.length === 1) {
        nodes[idx].mesh = mids[0];
      } else if (mids.length > 1) {
        for (const mi of mids) {
          const nidx = nodes.length;
          nodes.push({ mesh: mi, name: (gltfMeshes[mi] && gltfMeshes[mi].name) || '' });
          kids.push(nidx);
        }
      }
      if (t && t.name) nodes[idx].name = String(t.name);
      if (!nodes[idx].name && mids.length === 1) nodes[idx].name = (gltfMeshes[mids[0]] && gltfMeshes[mids[0]].name) || '';
      if (kids.length) nodes[idx].children = kids;
      return idx;
    };
    sceneRoots = hierarchy.map(addNode);
  } else {
    for (let i = 0; i < gltfMeshes.length; i++) {
      nodes.push({ mesh: i, name: gltfMeshes[i].name || ('节点' + (nodes.length + 1)) });
    }
    sceneRoots = nodes.map((_, i) => i);
  }

  const gltf = {
    asset: { version: '2.0', generator: 'productbook-server (occt-import-js)' },
    scene: 0,
    scenes: [{ nodes: sceneRoots }],
    nodes,
    meshes: gltfMeshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: cursor }],
  };

  const jsonBytes = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const jsonPadded = Buffer.alloc(jsonBytes.length + jsonPad, 0x20);
  jsonBytes.copy(jsonPadded);

  const binTotal = cursor;
  const binPad = (4 - (binTotal % 4)) % 4;
  const binLen = binTotal + binPad;

  const total = 12 + 8 + jsonPadded.length + 8 + binLen;
  const out = Buffer.alloc(total);
  let off = 0;
  function writeU32(v) { out.writeUInt32LE(v, off); off += 4; }

  writeU32(0x46546C67);
  writeU32(2);
  writeU32(total);
  writeU32(jsonPadded.length);
  writeU32(0x4E4F534A);
  jsonPadded.copy(out, off); off += jsonPadded.length;
  writeU32(binLen);
  writeU32(0x004E4942);
  for (const c of chunks) { Buffer.from(c).copy(out, off); off += c.length; }
  return out;
}

(async () => {
  const t0 = Date.now();
  try {
    const outFile = process.argv[2];
    const inputs = process.argv.slice(3).filter(Boolean);
    if (!outFile || !inputs.length) throw new Error('用法：node convert-step.cjs <输出.glb> <输入1> [输入2 ...]');
    const totalSize = inputs.reduce((n, p) => { try { return n + fs.statSync(p).size; } catch { return n; } }, 0);
    const allStep = inputs.every((p) => /\.(step|stp|igs|iges)$/i.test(p));
    /* 默认不做体积上限拦截；如需限制，可设置环境变量 PBOOK_MAX_STEP_MB */
    const maxMb = Number(process.env.PBOOK_MAX_STEP_MB || 0);
    if (maxMb > 0 && totalSize > maxMb * 1024 * 1024 && !process.env.PBOOK_NATIVE_FORCE) {
      throw new Error('文件超过 ' + maxMb + 'MB，已按 PBOOK_MAX_STEP_MB 限制拒绝转换。');
    }
    const nativeUsable = (() => {
      try { return allStep && !!NATIVE_PYTHON && fs.existsSync(NATIVE_PYTHON) && fs.existsSync(NATIVE_SCRIPT); } catch { return false; }
    })();

    function runNative() {
      /* 超大 STEP / WASM 失败：服务器原生 OCCT 64 位转换 */
      const files = [];
      const nat = convertNativeMeshes(inputs);
      for (const p of inputs) files.push({ file: path.basename(p), ok: true, meshes: null });
      return { meshes: nat.meshes, engine: nat.engine, files, hierarchy: [] };
    }
    async function runWasm() {
      const files = [];
      const allMeshes = [];
      const hierarchy = [];
      const occtimportjs = require(path.join(OCCT_DIR, 'occt-import-js.js'));
      const occt = await occtimportjs({ locateFile: (p) => path.join(OCCT_DIR, p) });
      for (const inFile of inputs) {
        const base = path.basename(inFile).replace(/\.[^.]+$/, '');
        const entry = { file: path.basename(inFile), ok: false, meshes: 0 };
        try {
          if (!fs.existsSync(inFile)) throw new Error('输入文件不存在');
          const buf = fs.readFileSync(inFile);
          const lower = String(inFile).toLowerCase();
          /* 2026-12-20 复核整改 R10：按内容识别 IGES（部分入库 .step 实为 IGES），避免送错读取器。 */
          let isIges = lower.endsWith('.igs') || lower.endsWith('.iges');
          if (!isIges && !lower.endsWith('.brep')) {
            try {
              const head = buf.subarray(0, Math.min(buf.length, 4096)).toString('latin1');
              if (!/ISO-10303-21/.test(head.slice(0, 1024)) && (/IGES/.test(head) || /(?:^|\r?\n).{72}[SGDPT]\s*\d+/.test(head))) isIges = true;
            } catch { /* ignore sniff errors */ }
          }
          let result;
          if (isIges) result = occt.ReadIgesFile(buf, null);
          else if (lower.endsWith('.brep')) result = occt.ReadBrepFile(buf, null);
          else result = occt.ReadStepFile(buf, null);
          const meshes = (result && result.meshes) || [];
          if (!result || !result.success || !meshes.length) throw new Error('几何解析失败（空模型或格式不支持）');
          const baseIndex = allMeshes.length;
          for (const m of meshes) {
            if (!m.name) m.name = base;
            allMeshes.push(m);
          }
          if (result.root && Array.isArray(result.root.children) && result.root.children.length) {
            const mapTree = (n) => ({
              name: n && n.name ? n.name : '',
              meshes: (n && Array.isArray(n.meshes)) ? n.meshes.map((i) => i + baseIndex) : [],
              children: (n && Array.isArray(n.children)) ? n.children.map(mapTree) : [],
            });
            hierarchy.push(mapTree(result.root));
          } else if (result.root) {
            /* 无子节点的单件：当作一个零件节点 */
            hierarchy.push({ name: (result.root && result.root.name) || base, meshes: meshes.map((_, i) => i + baseIndex), children: [] });
          }
          entry.ok = true;
          entry.meshes = meshes.length;
        } catch (e) {
          entry.error = (e && e.message) ? e.message : String(e);
        }
        files.push(entry);
      }
      return { meshes: allMeshes, hierarchy, files, engine: 'server-wasm' };
    }

    let res = null;
    if ((FORCE_NATIVE || totalSize > NATIVE_LIMIT) && nativeUsable) {
      res = runNative();
      res.glb = buildGlb(res.meshes, res.hierarchy);
    } else {
      try {
        const w = await runWasm();
        if (!w.meshes.length) throw new Error('所有文件都没有可用的三角网格：' + w.files.map((x) => x.file + '（' + (x.error || '空') + '）').join('；'));
        w.glb = buildGlb(w.meshes, w.hierarchy);
        res = w;
      } catch (eWasm) {
        if (!nativeUsable) throw eWasm;
        try {
          const n = runNative();
          n.glb = buildGlb(n.meshes, n.hierarchy);
          n.wasmFallback = true;
          n.wasmError = (eWasm && eWasm.message) ? String(eWasm.message).slice(0, 300) : String(eWasm);
          res = n;
        } catch (eNat) {
          throw new Error('WASM 转换失败，原生 OCCT 回退也失败：' + (eWasm && eWasm.message ? eWasm.message : eWasm) + ' / ' + (eNat && eNat.message ? eNat.message : eNat));
        }
      }
    }
    const glb = res.glb;
    fs.writeFileSync(outFile, glb);
    emit({
      ok: true, glbBytes: glb.length, meshes: res.meshes.length, files: res.files, engine: res.engine,
      ...(res.wasmFallback ? { wasmFallback: true, wasmError: res.wasmError } : {}),
      ms: Date.now() - t0,
    });
  } catch (e) {
    emit({ ok: false, error: (e && e.message) ? e.message : String(e), ms: Date.now() - t0 });
    process.exitCode = 1;
  }
})();
