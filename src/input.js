/**
 * Pointer input for the drawing canvas.
 * Maps CSS pixels to logical canvas pixels, filters noisy samples and emits a
 * clean polyline to the app. Works for mouse, touch and stylus (including
 * coalesced pointer events for smoother lines).
 */
import { dist2 } from './engine/geometry.js';

/**
 * @typedef {object} PointerHandlers
 * @property {(point: [number, number], event: PointerEvent) => void} onBegin
 * @property {(point: [number, number], event: PointerEvent) => void} onPoint
 * @property {() => void} onEnd
 * @property {(point: [number, number]|null) => void} [onHover]
 */

export class PointerPaintInput {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {PointerHandlers} handlers
   * @param {number} [minDistance=1.1] minimum logical px between accepted samples
   */
  constructor(canvas, handlers, minDistance = 1.1) {
    this.canvas = canvas;
    this.handlers = handlers;
    this.minDistanceSq = minDistance * minDistance;
    this.activePointerId = null;
    this.lastPoint = null;
    /** @type {[number, number]|null} */
    this.hoverPoint = null;

    this.onPointerDown = this.handlePointerDown.bind(this);
    this.onPointerMove = this.handlePointerMove.bind(this);
    this.onPointerUp = this.handlePointerUp.bind(this);
    this.onPointerCancel = this.handlePointerCancel.bind(this);
    this.onPointerLeave = this.handlePointerLeave.bind(this);
    this.onContextMenu = (event) => event.preventDefault();

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerCancel);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('contextmenu', this.onContextMenu);
  }

  /** @returns {boolean} */
  get isDrawing() {
    return this.activePointerId !== null;
  }

  /**
   * Convert a pointer event to logical canvas coordinates.
   * @param {PointerEvent} event
   * @returns {[number, number]}
   */
  toLogical(event) {
    const rect = this.canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / Math.max(1, rect.width)) * this.canvas.width;
    const y = ((event.clientY - rect.top) / Math.max(1, rect.height)) * this.canvas.height;
    return [x, y];
  }

  /**
   * @param {PointerEvent} event
   */
  handlePointerDown(event) {
    if (this.activePointerId !== null) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    const point = this.toLogical(event);
    this.activePointerId = event.pointerId;
    this.lastPoint = point;
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      /* pointer capture can fail for synthetic events; drawing still works */
    }
    this.handlers.onBegin(point, event);
  }

  /**
   * @param {PointerEvent} event
   */
  handlePointerMove(event) {
    if (this.activePointerId === null) {
      const point = this.toLogical(event);
      this.hoverPoint = point;
      this.handlers.onHover?.(point);
      return;
    }
    if (event.pointerId !== this.activePointerId) return;
    event.preventDefault();
    const samples = typeof event.getCoalescedEvents === 'function'
      ? event.getCoalescedEvents()
      : [event];
    for (const sample of samples) {
      const point = this.toLogical(sample);
      if (this.lastPoint && dist2(point, this.lastPoint) < this.minDistanceSq) continue;
      this.lastPoint = point;
      this.handlers.onPoint(point, event);
    }
  }

  /**
   * @param {PointerEvent} event
   */
  handlePointerUp(event) {
    if (event.pointerId !== this.activePointerId) return;
    event.preventDefault();
    this.finish();
  }

  /**
   * @param {PointerEvent} event
   */
  handlePointerCancel(event) {
    if (event.pointerId !== this.activePointerId) return;
    this.finish();
  }

  /**
   * @param {PointerEvent} event
   */
  handlePointerLeave() {
    this.hoverPoint = null;
    if (this.activePointerId === null) this.handlers.onHover?.(null);
  }

  finish() {
    const pointerId = this.activePointerId;
    this.activePointerId = null;
    this.lastPoint = null;
    if (pointerId !== null) {
      try {
        this.canvas.releasePointerCapture(pointerId);
      } catch {
        /* already released */
      }
    }
    this.handlers.onEnd();
  }

  destroy() {
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
  }
}
