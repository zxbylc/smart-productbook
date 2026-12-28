/* 模型转换 Worker：在后台线程用 OCCT WASM 把 STEP/IGES/BREP 转成 GLB，
 * 主线程不阻塞（页面不会"无响应"）。
 *
 * 与服务器端 lib/convert-step.cjs 保持同一套 GLB 生成规则：
 *  - 按装配树生成嵌套节点（保留装配树/零件层级）
 *  - 无颜色 STEP 按零件分配配色
 *  - 支持多个 STEP/IGES/BREP 合并为一个 GLB
 */
/* global occtimportjs */
'use strict';

var VENDOR = new URL('vendor/occt/', self.location.href).href;
var occtPromise = null;

function loadOcct() {
  if (occtPromise) return occtPromise;
  importScripts(VENDOR + 'occt-import-js.js');
  var factory = self.occtimportjs || (typeof occtimportjs === 'function' ? occtimportjs : null);
  if (typeof factory !== 'function') throw new Error('转换引擎初始化失败（occtimportjs 未定义）');
  occtPromise = factory({
    locateFile: function (p) {
      return VENDOR + p + (String(p).indexOf('.wasm') >= 0 ? '?v=20261218browser' : '');
    }
  });
  return occtPromise;
}

/* 产品书配色：STEP 通常不带外观颜色，按零件分配配色，和服务端转换保持一致。 */
var PART_COLORS = [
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
  return (arr instanceof Uint32Array) ? arr : new Uint32Array(arr);
}

/** 把 occt 装配树映射为 GLB 节点树，mesh 索引加上本文件的 baseIndex。 */
function mapTree(n, baseIndex) {
  var node = {
    name: (n && n.name) ? n.name : '',
    meshes: (n && Array.isArray(n.meshes)) ? n.meshes.map(function (i) { return i + baseIndex; }) : [],
    children: []
  };
  if (n && Array.isArray(n.children) && n.children.length) {
    node.children = n.children.map(function (c) { return mapTree(c, baseIndex); });
  }
  return node;
}

/** 把 occt-import-js 的 meshes + 装配树打包成单文件 GLB（glTF 2.0）。
 *  hierarchy 可选；有层级时生成嵌套节点，无层级时退回平铺节点。 */
function buildGlb(meshes, hierarchy) {
  var chunks = [];
  var cursor = 0;
  var bufferViews = [];
  var accessors = [];
  var gltfMeshes = [];
  var nodes = [];
  var materials = [];

  function align4() {
    var pad = (4 - (cursor % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); cursor += pad; }
  }
  function pushBytes(bytes, target) {
    align4();
    var off = cursor;
    bufferViews.push({ buffer: 0, byteOffset: off, byteLength: bytes.byteLength, target: target });
    chunks.push(bytes);
    cursor += bytes.byteLength;
    return bufferViews.length - 1;
  }

  materials.push({
    name: '默认材质',
    doubleSided: true,
    pbrMetallicRoughness: { baseColorFactor: [0.72, 0.75, 0.80, 1], metallicFactor: 0.15, roughnessFactor: 0.55 }
  });

  var used = 0;
  for (var i = 0; i < (meshes || []).length; i++) {
    var m = meshes[i] || {};
    var pos = asFloat32(m.attributes && m.attributes.position && m.attributes.position.array);
    if (!pos || pos.length < 9) continue;
    var nor = asFloat32(m.attributes && m.attributes.normal && m.attributes.normal.array);
    if (nor && nor.length !== pos.length) nor = null;
    var idx = asUint32(m.index && m.index.array);

    var min = [Infinity, Infinity, Infinity];
    var max = [-Infinity, -Infinity, -Infinity];
    for (var v = 0; v < pos.length; v += 3) {
      for (var k = 0; k < 3; k++) {
        var val = pos[v + k];
        if (val < min[k]) min[k] = val;
        if (val > max[k]) max[k] = val;
      }
    }
    if (!isFinite(min[0])) continue;

    var posBytes = new Uint8Array(pos.buffer.slice(pos.byteOffset, pos.byteOffset + pos.byteLength));
    var posView = pushBytes(posBytes, 34962);
    var posAcc = accessors.length;
    accessors.push({ bufferView: posView, byteOffset: 0, componentType: 5126, count: pos.length / 3, type: 'VEC3', min: min, max: max });

    var attrs = { POSITION: posAcc };
    if (nor) {
      var norBytes = new Uint8Array(nor.buffer.slice(nor.byteOffset, nor.byteOffset + nor.byteLength));
      var norView = pushBytes(norBytes, 34962);
      var norAcc = accessors.length;
      accessors.push({ bufferView: norView, byteOffset: 0, componentType: 5126, count: nor.length / 3, type: 'VEC3' });
      attrs.NORMAL = norAcc;
    }

    var primitive = { attributes: attrs, material: 0 };
    if (idx && idx.length) {
      var useShort = (pos.length / 3) < 65536;
      var idxTyped = useShort ? new Uint16Array(idx) : idx;
      var idxBytes = new Uint8Array(idxTyped.buffer.slice(idxTyped.byteOffset, idxTyped.byteOffset + idxTyped.byteLength));
      var idxView = pushBytes(idxBytes, 34963);
      var idxAcc = accessors.length;
      accessors.push({ bufferView: idxView, byteOffset: 0, componentType: useShort ? 5123 : 5125, count: idxTyped.length, type: 'SCALAR' });
      primitive.indices = idxAcc;
    }

    // OCCT 提供的零件色优先，标记来源以区分旧文件中的循环色。
    var hasColor = Array.isArray(m.color) && m.color.length >= 3 &&
      m.color.slice(0, 3).every(function (c) { return Number.isFinite(c) && c >= 0 && c <= 1; });
    var color = hasColor ? m.color : PART_COLORS[used % PART_COLORS.length];
    var matIndex = materials.length;
    materials.push({
      name: '材质' + (materials.length + 1),
      extras: hasColor ? { pbCadColor: true } : undefined,
      doubleSided: true,
      pbrMetallicRoughness: { baseColorFactor: [color[0], color[1], color[2], 1], metallicFactor: 0.15, roughnessFactor: 0.55 }
    });
    primitive.material = matIndex;
    gltfMeshes.push({ name: m.name || ('mesh_' + (gltfMeshes.length + 1)), primitives: [primitive] });
    used++;
  }
  if (!used) throw new Error('模型没有可用的三角网格（可能是空装配或仅曲线）');

  var sceneRoots;
  if (Array.isArray(hierarchy) && hierarchy.length) {
    var addNode = function (t) {
      var idx = nodes.length;
      nodes.push({});
      var kids = [];
      var children = (t && Array.isArray(t.children)) ? t.children : [];
      for (var ci = 0; ci < children.length; ci++) kids.push(addNode(children[ci]));
      var mids = (t && Array.isArray(t.meshes)) ? t.meshes.filter(function (mi) { return mi >= 0 && mi < gltfMeshes.length; }) : [];
      if (mids.length === 1) {
        nodes[idx].mesh = mids[0];
      } else if (mids.length > 1) {
        for (var mi = 0; mi < mids.length; mi++) {
          var nidx = nodes.length;
          nodes.push({ mesh: mids[mi], name: (gltfMeshes[mids[mi]] && gltfMeshes[mids[mi]].name) || '' });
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
    for (var ni = 0; ni < gltfMeshes.length; ni++) {
      nodes.push({ mesh: ni, name: gltfMeshes[ni].name || ('节点' + (nodes.length + 1)) });
    }
    sceneRoots = nodes.map(function (_, i) { return i; });
  }

  var gltf = {
    asset: { version: '2.0', generator: 'productbook-web (occt-import-js)' },
    scene: 0,
    scenes: [{ nodes: sceneRoots }],
    nodes: nodes,
    meshes: gltfMeshes,
    materials: materials,
    accessors: accessors,
    bufferViews: bufferViews,
    buffers: [{ byteLength: cursor }]
  };

  var jsonBytes = new TextEncoder().encode(JSON.stringify(gltf));
  var jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  var jsonPadded = new Uint8Array(jsonBytes.length + jsonPad);
  jsonPadded.set(jsonBytes);
  for (var jp = 0; jp < jsonPad; jp++) jsonPadded[jsonBytes.length + jp] = 0x20;

  var binTotal = cursor;
  var binPad = (4 - (binTotal % 4)) % 4;
  var binLen = binTotal + binPad;

  var total = 12 + 8 + jsonPadded.length + 8 + binLen;
  var out = new ArrayBuffer(total);
  var dv = new DataView(out);
  var u8 = new Uint8Array(out);
  var off = 0;
  function writeU32(v) { dv.setUint32(off, v, true); off += 4; }

  writeU32(0x46546C67);
  writeU32(2);
  writeU32(total);
  writeU32(jsonPadded.length);
  writeU32(0x4E4F534A);
  u8.set(jsonPadded, off); off += jsonPadded.length;
  writeU32(binLen);
  writeU32(0x004E4942);
  for (var c = 0; c < chunks.length; c++) { u8.set(chunks[c], off); off += chunks[c].length; }
  return out;
}

function parseInput(occt, input, baseIndex) {
  var name = String((input && input.name) || 'model.step');
  var base = name.replace(/\.[^.]+$/, '') || name;
  var lower = name.toLowerCase();
  var bytes = new Uint8Array(input.buffer);
  var result;
  if (lower.endsWith('.igs') || lower.endsWith('.iges')) result = occt.ReadIgesFile(bytes, null);
  else if (lower.endsWith('.brep')) result = occt.ReadBrepFile(bytes, null);
  else result = occt.ReadStepFile(bytes, null);
  if (!result || !result.success) throw new Error('几何解析失败（文件可能损坏或含不支持的实体）');
  var meshes = (result.meshes || []).slice();
  if (!meshes.length) throw new Error('模型没有可用的三角网格');
  var local = [];
  for (var i = 0; i < meshes.length; i++) {
    var m = meshes[i] || {};
    if (!m.name) m.name = base;
    local.push(m);
  }
  var hierarchyNode;
  if (result.root && Array.isArray(result.root.children) && result.root.children.length) {
    hierarchyNode = mapTree(result.root, baseIndex);
  } else if (result.root) {
    hierarchyNode = {
      name: result.root.name || base,
      meshes: local.map(function (_, i) { return baseIndex + i; }),
      children: []
    };
  } else {
    hierarchyNode = {
      name: base,
      meshes: local.map(function (_, i) { return baseIndex + i; }),
      children: []
    };
  }
  return { meshes: local, hierarchyNode: hierarchyNode };
}

self.onmessage = async function (ev) {
  var data = ev.data || {};
  var id = data.id;
  var t0 = Date.now();
  try {
    var inputs = Array.isArray(data.files)
      ? data.files
      : (data.buffer ? [{ name: data.name || 'model.step', buffer: data.buffer }] : []);
    if (!inputs.length) throw new Error('没有待转换的模型文件');
    var occt = await loadOcct();
    var allMeshes = [];
    var hierarchy = [];
    var files = [];
    for (var i = 0; i < inputs.length; i++) {
      var inp = inputs[i] || {};
      var label = String(inp.name || ('文件 ' + (i + 1)));
      self.postMessage({
        id: id,
        type: 'progress',
        message: '正在转换 ' + label + (inputs.length > 1 ? '（' + (i + 1) + '/' + inputs.length + '）' : '')
      });
      try {
        var parsed = parseInput(occt, inp, allMeshes.length);
        for (var j = 0; j < parsed.meshes.length; j++) allMeshes.push(parsed.meshes[j]);
        if (parsed.hierarchyNode) hierarchy.push(parsed.hierarchyNode);
        files.push({ file: label, ok: true, meshes: parsed.meshes.length });
      } catch (e) {
        throw new Error(label + '：' + ((e && e.message) ? e.message : String(e)));
      }
      inputs[i] = null;
    }
    self.postMessage({ id: id, type: 'progress', message: '正在打包 GLB…' });
    var glb = buildGlb(allMeshes, hierarchy);
    self.postMessage({
      id: id,
      ok: true,
      glb: glb,
      meshes: allMeshes.length,
      files: files,
      engine: 'browser-wasm',
      engineVersion: '0.0.23',
      ms: Date.now() - t0
    }, [glb]);
  } catch (e) {
    self.postMessage({
      id: id,
      ok: false,
      message: (e && e.message) ? e.message : String(e),
      engine: 'browser-wasm',
      ms: Date.now() - t0
    });
  }
};
