export function conservativeServerTime(serverNow: number, observedMonotonic: number, observedWall: number, monotonicNow: number, wallNow: number): number {
  return serverNow + Math.max(0, monotonicNow - observedMonotonic, wallNow - observedWall);
}
