/**
 * Polyline geometry helpers shared by input and renderer.
 * Points are `[x, y]` pairs in logical canvas pixels.
 */

/**
 * Ramer-Douglas-Peucker simplification. Keeps the silhouette of hand-drawn
 * input while throwing away jittery pointer samples.
 * @param {number[][]} points
 * @param {number} [epsilon=0.6] max distance in logical px
 * @returns {number[][]} simplified copy
 */
export function simplifyPath(points, epsilon = 0.6) {
  if (!Array.isArray(points) || points.length <= 2) {
    return (points || []).map((p) => [p[0], p[1]]);
  }
  const sq = epsilon * epsilon;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  /** @type {Array<[number, number]>} */
  const stack = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop();
    const ax = points[a][0];
    const ay = points[a][1];
    const bx = points[b][0];
    const by = points[b][1];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let maxDist = -1;
    let maxIndex = -1;
    for (let i = a + 1; i < b; i += 1) {
      const px = points[i][0];
      const py = points[i][1];
      let d;
      if (len2 === 0) {
        d = (px - ax) * (px - ax) + (py - ay) * (py - ay);
      } else {
        let t = ((px - ax) * dx + (py - ay) * dy) / len2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const cx = ax + t * dx;
        const cy = ay + t * dy;
        d = (px - cx) * (px - cx) + (py - cy) * (py - cy);
      }
      if (d > maxDist) {
        maxDist = d;
        maxIndex = i;
      }
    }
    if (maxDist > sq && maxIndex > 0) {
      keep[maxIndex] = 1;
      stack.push([a, maxIndex], [maxIndex, b]);
    }
  }
  const out = [];
  for (let i = 0; i < points.length; i += 1) {
    if (keep[i]) out.push([points[i][0], points[i][1]]);
  }
  return out;
}

/**
 * Resample a polyline at (approximately) fixed arc length. Also computes a
 * unit perpendicular normal for each sample. Single-point input yields one
 * sample so that taps still leave a dot.
 * @param {number[][]} points
 * @param {number} spacing desired distance between samples in logical px (>= 0.5)
 * @returns {{items: Array<{x: number, y: number, nx: number, ny: number, arc: number}>, length: number}}
 */
export function resamplePolyline(points, spacing) {
  const step = Math.max(0.5, spacing);
  const items = [];
  if (!Array.isArray(points) || points.length === 0) return { items, length: 0 };
  const pts = points.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (pts.length === 0) return { items, length: 0 };
  if (pts.length === 1) {
    items.push({ x: pts[0][0], y: pts[0][1], nx: 0, ny: -1, arc: 0 });
    return { items, length: 0 };
  }

  let arc = 0;
  let nextSample = 0;
  let prevNx = 0;
  let prevNy = -1;
  let distanceWalked = 0;

  // Always include the first point.
  items.push({ x: pts[0][0], y: pts[0][1], nx: 0, ny: -1, arc: 0 });

  for (let i = 1; i < pts.length; i += 1) {
    const x0 = pts[i - 1][0];
    const y0 = pts[i - 1][1];
    const x1 = pts[i][0];
    const y1 = pts[i][1];
    const dx = x1 - x0;
    const dy = y1 - y0;
    const segLen = Math.hypot(dx, dy);
    if (segLen < 1e-9) continue;
    const nx = -dy / segLen;
    const ny = dx / segLen;
    prevNx = nx;
    prevNy = ny;
    const segStart = distanceWalked;
    const segEnd = segStart + segLen;
    nextSample = nextSample <= segStart ? segStart + step : nextSample;
    while (nextSample <= segEnd) {
      const t = (nextSample - segStart) / segLen;
      items.push({
        x: x0 + dx * t,
        y: y0 + dy * t,
        nx,
        ny,
        arc: nextSample,
      });
      nextSample += step;
    }
    distanceWalked = segEnd;
    arc = segEnd;
  }

  const last = pts[pts.length - 1];
  const tail = items[items.length - 1];
  const tailGap = Math.hypot(last[0] - tail.x, last[1] - tail.y);
  if (tailGap > step * 0.35) {
    items.push({ x: last[0], y: last[1], nx: prevNx, ny: prevNy, arc: arc });
  } else {
    // Snap the last sample exactly onto the endpoint for crisp stroke ends.
    tail.x = last[0];
    tail.y = last[1];
    tail.arc = arc;
  }
  return { items, length: arc };
}

/**
 * Squared distance between two points.
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number}
 */
export function dist2(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return dx * dx + dy * dy;
}
