/**
 * How many workers may share a job. Half of the processor's cores at most, so that the screen, the engine and other apps
 * keep theirs, and one on a device with little memory.
 */
export function helpersFor(most: number): number {
  const { hardwareConcurrency = 2, deviceMemory = 4 } = navigator as Navigator & { readonly deviceMemory?: number };
  return deviceMemory < 3 ? 1 : Math.max(1, Math.min(most, Math.floor(hardwareConcurrency / 2)));
}
