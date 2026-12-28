/** 网格参考测量，世界坐标以 mm 计；不冒充 STEP/B-rep 的精密圆边识别。 */
import * as THREE from 'three';

export type MeasureMode = 'entities' | 'distance' | 'perimeter' | 'diameter' | 'angle';
export interface MeasureResult {
  mode: MeasureMode;
  value: number;
  diameter?: number;
  circumference?: number;
}
export interface MeasurementState {
  mode: MeasureMode;
  pointCount: number;
  resultCount: number;
  result: MeasureResult | null;
  message: string;
  complete: boolean;
  engineering?: import('./engineeringMeasurement').EngineeringState;
}
export interface CircleMeasurement {
  center: THREE.Vector3;
  normal: THREE.Vector3;
  radius: number;
  diameter: number;
  circumference: number;
}
const finite = (p: THREE.Vector3) => [p.x, p.y, p.z].every(Number.isFinite);

/** 三个不共线的同圆点定圆；先平移再计算，避免大坐标引起消减误差。 */
export function circleThroughThreePoints(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): CircleMeasurement | null {
  if (![a, b, c].every(finite)) return null;
  const u = b.clone().sub(a), v = c.clone().sub(a);
  const uu = u.lengthSq(), vv = v.lengthSq();
  const n = u.clone().cross(v), nn = n.lengthSq();
  if (uu === 0 || vv === 0 || nn <= uu * vv * 1e-10) return null;
  const offset = v.clone().cross(n).multiplyScalar(uu)
    .add(n.clone().cross(u).multiplyScalar(vv)).multiplyScalar(1 / (2 * nn));
  const radius = offset.length();
  const center = a.clone().add(offset);
  if (!Number.isFinite(radius) || radius <= 0 || !finite(center)) return null;
  return { center, normal: n.normalize(), radius, diameter: 2 * radius, circumference: 2 * Math.PI * radius };
}

/** 按点选顺序计算闭合折线总长（含末点→首点），不把开链长误报为周长。 */
export function closedPolylinePerimeter(points: readonly THREE.Vector3[]): number | null {
  if (points.length < 3 || !points.every(finite)) return null;
  const a = points[0];
  const basis = points.find((p) => p.distanceToSquared(a) > 0);
  if (!basis) return null;
  const u = basis.clone().sub(a);
  if (!points.some((p) => {
    const v = p.clone().sub(a);
    return u.clone().cross(v).lengthSq() > u.lengthSq() * v.lengthSq() * 1e-10;
  })) return null;
  const length = points.reduce((sum, p, i) => sum + p.distanceTo(points[(i + 1) % points.length]), 0);
  return Number.isFinite(length) ? length : null;
}
