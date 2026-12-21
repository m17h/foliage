// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
export function equalPowerPan(pan: number): [number,number] {
  const a=(Math.max(-1,Math.min(1,pan))+1)*Math.PI/4;
  return [Math.cos(a),Math.sin(a)];
}
/** M/S are half-sum/half-difference so decoding preserves original level. */
export const toMidSide = (L: number,R: number): [number,number] => [(L+R)*.5,(L-R)*.5];
export const fromMidSide = (mid: number,side: number): [number,number] => [mid+side,mid-side];
