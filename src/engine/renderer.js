/**
 * Pixel-art stroke renderer.
 *
 * Strokes are stored as sparse pointer polylines. Every frame we resample each
 * polyline, apply a deterministic animated offset per stamp (the "wiggle") and
 * draw crisp, un-antialiased pixel stamps into an art layer. The art layer is
 * composited over the project background, so eraser strokes behave as real
 * erasers (they punch holes in the art layer and reveal the background).
 */
import { getBrush, stampSpacing, waveAmplitude } from './brushes.js';
import { resamplePolyline } from './geometry.js';
import { TAU, hash3, rand01, triangleWave } from './noise.js';

/**
 * Draw a filled pixel disc (no antialiasing: one fillRect per row).
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} cx
 * @param {number} cy
 * @param {number} radius in logical px
 */
function fillPixelDisc(ctx, cx, cy, radius) {
  const r = Math.max(0.5, radius);
  const icx = Math.round(cx);
  const icy = Math.round(cy);
  if (r < 1) {
    ctx.fillRect(icx, icy, 1, 1);
    return;
  }
  const ri = Math.round(r);
  for (let dy = -ri; dy <= ri; dy += 1) {
    const span = Math.sqrt(Math.max(0, r * r - dy * dy)) + 0.25;
    const dx = Math.floor(span);
    ctx.fillRect(icx - dx, icy + dy, dx * 2 + 1, 1);
  }
}

/**
 * Draw a pixel ring.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} cx
 * @param {number} cy
 * @param {number} radius outer radius
 * @param {number} thickness ring thickness
 */
function fillPixelRing(ctx, cx, cy, radius, thickness) {
  const r = Math.max(2, radius);
  const inner = Math.max(0.5, r - Math.max(1, thickness));
  const icx = Math.round(cx);
  const icy = Math.round(cy);
  const ri = Math.round(r);
  for (let dy = -ri; dy <= ri; dy += 1) {
    const outerSpan = Math.floor(Math.sqrt(Math.max(0, r * r - dy * dy)) + 0.25);
    if (Math.abs(dy) >= inner) {
      ctx.fillRect(icx - outerSpan, icy + dy, outerSpan * 2 + 1, 1);
    } else {
      const innerSpan = Math.floor(Math.sqrt(Math.max(0, inner * inner - dy * dy)) + 0.25);
      const width = outerSpan - innerSpan;
      if (width > 0) {
        ctx.fillRect(icx - outerSpan, icy + dy, width, 1);
        ctx.fillRect(icx + innerSpan + 1, icy + dy, width, 1);
      }
    }
  }
}

/**
 * Per-stroke resampling cache. Keys are stroke objects; a signature guards
 * against a live stroke growing while the pointer moves.
 * @type {WeakMap<object, {sig: string, items: Array<{x:number,y:number,nx:number,ny:number,arc:number,phase:number}>}>}
 */
const prepCache = new WeakMap();

/**
 * @param {import('./project.js').Stroke} stroke
 * @param {import('./brushes.js').Brush} brush
 */
function prepareStroke(stroke, brush) {
  const sig = `${stroke.brush}|${stroke.size}|${stroke.points.length}|${
    stroke.points.length > 0 ? `${stroke.points[0][0]},${stroke.points[0][1]}` : ''
  }`;
  const cached = prepCache.get(stroke);
  if (cached && cached.sig === sig) return cached.items;
  const { items } = resamplePolyline(stroke.points, stampSpacing(brush, stroke.size));
  const withPhases = items.map((item, index) => ({
    ...item,
    phase: rand01(hash3(stroke.seed, index, 1)) * TAU,
  }));
  prepCache.set(stroke, { sig, items: withPhases });
  return withPhases;
}

/**
 * Compute the perpendicular offset and size multiplier for one stamp.
 * @param {import('./brushes.js').Brush} brush
 * @param {import('./project.js').Stroke} stroke
 * @param {{arc: number, phase: number}} item
 * @param {number} index stamp index
 * @param {number} time animation time (seconds)
 * @param {number} wiggle amplitude multiplier
 * @returns {{offset: number, sizeMul: number}}
 */
function stampMotion(brush, stroke, item, index, time, wiggle) {
  const amp = waveAmplitude(brush, stroke.size) * wiggle;
  const wave = item.arc * brush.wave.freq + item.phase;
  let offset = 0;
  let sizeMul = 1;
  switch (brush.wave.mode) {
    case 'boil': {
      const fps = brush.wave.boilFps || 9;
      const frame = Math.floor(time * fps) % 3;
      offset = (rand01(hash3(stroke.seed ^ 0x2c1b3c6d, index, frame)) * 2 - 1) * amp;
      sizeMul = 1 + (rand01(hash3(stroke.seed ^ 0x297a2d39, index, frame)) * 2 - 1) * 0.16;
      break;
    }
    case 'zigzag':
      offset = triangleWave(wave + time * brush.wave.speed) * amp;
      break;
    case 'sine':
      offset = Math.sin(wave + time * brush.wave.speed) * amp;
      break;
    case 'spray': {
      // Quantize time so the fizz boils instead of shimmering at 60fps.
      const frame = Math.floor(time * 12);
      offset = (rand01(hash3(stroke.seed ^ 0x68e31da4, index, frame)) * 2 - 1) * amp * 0.35;
      break;
    }
    default:
      offset = 0;
  }
  if (brush.pulse) {
    sizeMul *= 1 + Math.sin(item.arc * 0.08 + item.phase + time * 3.1) * brush.pulse;
  }
  return { offset, sizeMul };
}

/**
 * Draw one pixel stamp.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('./brushes.js').Brush} brush
 * @param {import('./project.js').Stroke} stroke
 * @param {number} x
 * @param {number} y
 * @param {number} size
 * @param {number} index
 * @param {number} time
 */
function drawStamp(ctx, brush, stroke, x, y, size, index, time) {
  switch (brush.stamp) {
    case 'square': {
      const s = Math.max(1, Math.round(size));
      const half = Math.floor(s / 2);
      ctx.fillRect(Math.round(x) - half, Math.round(y) - half, s, s);
      break;
    }
    case 'disc':
      fillPixelDisc(ctx, x, y, Math.max(0.5, size / 2));
      break;
    case 'ring':
      fillPixelRing(ctx, x, y, Math.max(1.5, size / 2), Math.max(1, size * 0.22));
      break;
    case 'dash': {
      const period = brush.dash ? brush.dash.period : 3;
      const duty = brush.dash ? brush.dash.duty : 2;
      if (index % period >= duty) break;
      const s = Math.max(1, Math.round(size * 1.1));
      const half = Math.floor(s / 2);
      ctx.fillRect(Math.round(x) - half, Math.round(y) - half, s, s);
      break;
    }
    case 'spray': {
      const dots = 3;
      const radius = Math.max(1, size * 1.5);
      for (let dot = 0; dot < dots; dot += 1) {
        const angle = rand01(hash3(stroke.seed ^ 0x5f356495, index * 3 + dot, 17)) * TAU;
        const dist = Math.sqrt(rand01(hash3(stroke.seed ^ 0x1b873593, index * 3 + dot, 29))) * radius;
        ctx.fillRect(
          Math.round(x + Math.cos(angle) * dist),
          Math.round(y + Math.sin(angle) * dist),
          1,
          1,
        );
      }
      break;
    }
    default:
      ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
  }
}

/**
 * Draw a single stroke into a context at the given animation time.
 * @param {CanvasRenderingContext2D} ctx
 * @param {import('./project.js').Stroke} stroke
 * @param {number} time animation time in seconds
 * @param {number} wiggle amplitude multiplier
 */
export function drawStroke(ctx, stroke, time, wiggle) {
  if (!stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) return;
  const brush = getBrush(stroke.brush);
  const items = prepareStroke(stroke, brush);
  if (items.length === 0) return;
  const erase = stroke.erase === true;
  ctx.save();
  ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
  ctx.fillStyle = erase ? '#000000' : stroke.color || '#1f1d2b';
  ctx.globalAlpha = 1;
  const size = Math.max(1, Math.min(64, stroke.size || brush.defaultSize));
  const maxStamps = 20000;
  const count = Math.min(items.length, maxStamps);
  for (let index = 0; index < count; index += 1) {
    const item = items[index];
    const motion = stampMotion(brush, stroke, item, index, time, wiggle);
    const x = item.x + item.nx * motion.offset;
    const y = item.y + item.ny * motion.offset;
    drawStamp(ctx, brush, stroke, x, y, size * motion.sizeMul, index, time);
  }
  ctx.restore();
}

/**
 * Render a small animated preview of a brush (used by the brush picker).
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} brushId
 * @param {string} color
 * @param {number} width
 * @param {number} height
 * @param {number} [time=0.4]
 */
export function drawBrushSample(ctx, brushId, color, width, height, time = 0.4) {
  const brush = getBrush(brushId);
  const size = Math.max(1, Math.min(brush.defaultSize, height * 0.4));
  const steps = 28;
  const points = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    points.push([
      width * (0.1 + 0.8 * t),
      height * (0.55 + Math.sin(t * Math.PI * 1.7 - 0.5) * 0.26),
    ]);
  }
  drawStroke(
    ctx,
    {
      id: `sample_${brushId}`,
      brush: brushId,
      color,
      size,
      seed: 0x5eed1234,
      erase: false,
      points,
    },
    time,
    1,
  );
}

/**
 * Stateful renderer bound to one visible canvas.
 */
export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas low-res canvas sized to project dimensions
   * @param {import('./project.js').Project} project
   */
  constructor(canvas, project) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.art = document.createElement('canvas');
    this.artCtx = this.art.getContext('2d');
    this.frameCount = 0;
    this.setProject(project);
  }

  /**
   * Point the renderer at a (possibly new) project.
   * @param {import('./project.js').Project} project
   */
  setProject(project) {
    this.project = project;
    this.resize(project.width, project.height);
  }

  /**
   * Resize the working canvases to new logical dimensions.
   * @param {number} width
   * @param {number} height
   */
  resize(width, height) {
    this.width = width;
    this.height = height;
    this.canvas.width = width;
    this.canvas.height = height;
    this.art.width = width;
    this.art.height = height;
    this.ctx.imageSmoothingEnabled = false;
    this.artCtx.imageSmoothingEnabled = false;
    this.frameCount = 0;
  }

  /**
   * Draw the whole scene on the visible canvas.
   * @param {number} time animation time in seconds
   */
  render(time) {
    this.renderInto(this.ctx, time);
    this.frameCount += 1;
  }

  /**
   * Draw the whole scene into any 2D context (visible canvas or exporter).
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} time animation time in seconds
   */
  renderInto(ctx, time) {
    const project = this.project;
    const width = project.width;
    const height = project.height;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = project.bg;
    ctx.fillRect(0, 0, width, height);

    const art = this.artCtx;
    art.clearRect(0, 0, width, height);
    art.imageSmoothingEnabled = false;
    const wiggle = Number.isFinite(project.settings.wiggle) ? project.settings.wiggle : 1;
    for (const stroke of project.strokes) {
      drawStroke(art, stroke, time, wiggle);
    }
    ctx.drawImage(this.art, 0, 0);
    ctx.restore();
  }
}
