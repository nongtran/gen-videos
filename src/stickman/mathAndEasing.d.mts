export function clamp(x: number, a?: number, b?: number): number;
export function lerp(a: number, b: number, t: number): number;
export function seg(t: number, t0: number, t1: number, easeName?: string): number;
export function kf(t: number, keys: Array<[number, number, string?]>): number;
export function twoBoneIK(
  rootX: number,
  rootY: number,
  targetX: number,
  targetY: number,
  len1: number,
  len2: number,
  bendDir?: number,
): {
  rootX: number;
  rootY: number;
  midX: number;
  midY: number;
  endX: number;
  endY: number;
  foreAngle: number;
};
