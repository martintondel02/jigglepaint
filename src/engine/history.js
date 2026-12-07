/**
 * Snapshot-based undo/redo for artwork changes (strokes + background + size).
 * Animation settings intentionally are NOT part of history.
 */
import { cloneProject } from './project.js';

/** @typedef {import('./project.js').Project} Project */

/**
 * Snapshot the parts of a project that undo/redo covers.
 * @param {Project} project
 */
function snapshot(project) {
  return {
    width: project.width,
    height: project.height,
    bg: project.bg,
    strokes: cloneProject({ ...project, strokes: project.strokes }).strokes,
  };
}

export class History {
  /**
   * @param {number} [limit=60] max undo steps
   */
  constructor(limit = 60) {
    this.limit = Math.max(2, limit);
    /** @type {ReturnType<typeof snapshot>[]} */
    this.entries = [];
    this.index = -1;
  }

  /**
   * Start a fresh history with the current project state as the base.
   * @param {Project} project
   */
  reset(project) {
    this.entries = [snapshot(project)];
    this.index = 0;
  }

  /**
   * Record the current state as a new step.
   * @param {Project} project
   */
  record(project) {
    if (this.index < 0) {
      this.reset(project);
      return;
    }
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push(snapshot(project));
    if (this.entries.length > this.limit) this.entries.shift();
    this.index = this.entries.length - 1;
  }

  /** @returns {boolean} */
  canUndo() {
    return this.index > 0;
  }

  /** @returns {boolean} */
  canRedo() {
    return this.index >= 0 && this.index < this.entries.length - 1;
  }

  /**
   * Step back and return the snapshot to apply, or null.
   * @returns {{width:number,height:number,bg:string,strokes:import('./project.js').Stroke[]}|null}
   */
  undo() {
    if (!this.canUndo()) return null;
    this.index -= 1;
    return this.entries[this.index];
  }

  /**
   * Step forward and return the snapshot to apply, or null.
   * @returns {{width:number,height:number,bg:string,strokes:import('./project.js').Stroke[]}|null}
   */
  redo() {
    if (!this.canRedo()) return null;
    this.index += 1;
    return this.entries[this.index];
  }
}
