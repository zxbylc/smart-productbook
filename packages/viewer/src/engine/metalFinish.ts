import { Color, type MeshStandardMaterial } from 'three';

// 这些旧转换器写入循环色或默认灰，不能将其当作设计师指定的颜色。
const generatedPalettes = new Set([
  'productbook-server (occt-import-js)', 'productbook-web (occt-import-js)',
  'productbook-cad-glb-writer', 'productbook stl2glb', 'pb-stl2glb',
  'ocp-native-occt', 'p09-native-ocp',
]);

export type Finish = Pick<MeshStandardMaterial, 'color' | 'metalness' | 'roughness'>;

function finish(rgb: number, metalness: number, roughness: number): Finish {
  return { color: new Color(rgb), metalness, roughness };
}

// 色值按 sRGB 定义，Three.js 在加载和渲染时负责颜色空间转换。
const steel = [
  finish(0xbac2ca, 0.82, 0.30), finish(0x929da9, 0.78, 0.35),
  finish(0xd0d4d8, 0.84, 0.28), finish(0x717c88, 0.76, 0.39),
];
const brass = finish(0xe0b66d, 0.8, 0.32);
const copper = finish(0xd59270, 0.8, 0.34);
const aluminium = finish(0xd6dade, 0.73, 0.38);
const rubber = finish(0x34383c, 0.02, 0.78);

export function metalFinish(
  mat: MeshStandardMaterial, generator: string, name: string, variant: number,
  authoredPbr: boolean, authoredColor: boolean,
): Finish {
  const original = { color: mat.color, metalness: mat.metalness, roughness: mat.roughness };
  if (!mat.isMeshStandardMaterial || mat.map || mat.vertexColors || mat.transparent ||
      mat.metalnessMap || mat.roughnessMap || 'isMeshPhysicalMaterial' in mat ||
      mat.emissive.getHex() !== 0) return original;

  const generated = generatedPalettes.has(generator);
  if (!generated && authoredPbr) return original;
  if (generated ? mat.userData.pbCadColor : authoredColor) {
    // 保持 CAD 零件原色，鲜艳的喷涂面只加柔和反光。
    const { r, g, b } = mat.color;
    const painted = Math.max(r, g, b) - Math.min(r, g, b) > 0.14;
    return { color: mat.color, metalness: painted ? 0.24 : 0.68, roughness: painted ? 0.4 : 0.35 };
  }
  if (/橡胶|密封圈|胶带|皮带$|rubber|o[-_ ]?ring\b/i.test(name)) return rubber;
  if (/黄铜|brass/i.test(name)) return brass;
  if (/紫铜|红铜|纯铜|铜管|铜排|copper/i.test(name)) return copper;
  if (/铝|alumini?um/i.test(name)) return aluminium;
  return steel[variant % steel.length];
}
