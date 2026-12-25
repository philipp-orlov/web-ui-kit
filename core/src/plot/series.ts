// Copyright (c) 2026 Philipp Orlov

// Series of numbers over a numeric axis: smoothing, lookup and ranges.

/**
 * The exponential moving average that TensorBoard draws: `weight` (0..1) of the past, corrected for the missing past at
 * the start. A value that is not finite stays as it is and does not change the average.
 */
export function smoothValues(values: readonly number[], weight: number): number[] {
  if (weight <= 0) return [...values];
  let last = 0;
  let count = 0;
  return values.map(v => {
    if (!Number.isFinite(v)) return v;
    last = last * weight + (1 - weight) * v;
    count++;
    return last / (1 - weight ** count);
  });
}

/** The index of the value nearest to `x` in ascending `xs`; -1 when there is none. */
export function nearestIndex(xs: readonly number[], x: number): number {
  if (!xs.length) return -1;
  let low = 0;
  let high = xs.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (xs[middle] <= x) low = middle;
    else high = middle;
  }
  return x - xs[low] <= xs[high] - x ? low : high;
}

/** The value at a share (0..1) of the sorted values. */
export function quantile(sorted: readonly number[], share: number): number {
  if (!sorted.length) return NaN;
  const at = share * (sorted.length - 1);
  const i = Math.floor(at);
  return i + 1 < sorted.length ? sorted[i] + (sorted[i + 1] - sorted[i]) * (at - i) : sorted[i];
}
