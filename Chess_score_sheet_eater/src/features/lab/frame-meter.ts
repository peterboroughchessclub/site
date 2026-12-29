export interface FrameReport {
  readonly framesPerSecond: number;
  readonly longestGapMs: number;
}

/**
 * Counts how often the browser manages to draw. requestAnimationFrame calls back once
 * per screen refresh, but only if the page's thread is free, so gaps are blocked time.
 */
export function startFrameMeter(onFrame: (elapsedMs: number) => void): () => FrameReport {
  const start = performance.now();
  let last = start;
  let frames = 0;
  let longestGapMs = 0;

  let handle = requestAnimationFrame(function tick() {
    const now = performance.now();
    longestGapMs = Math.max(longestGapMs, now - last);
    last = now;
    frames += 1;
    onFrame(now - start);
    handle = requestAnimationFrame(tick);
  });

  return () => {
    cancelAnimationFrame(handle);
    const now = performance.now();
    return {
      framesPerSecond: (frames * 1000) / (now - start),
      longestGapMs: Math.max(longestGapMs, now - last),
    };
  };
}
