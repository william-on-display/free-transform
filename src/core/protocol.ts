import type { Mat, Rect } from './geom.ts';
import type { Options, TransformState } from './state.ts';

export type Tool = 'free' | 'skew' | 'distort' | 'perspective' | 'warp';

export interface Picture { bytes: Uint8Array; rect: Rect }

export interface SelectionInfo {
  token: number;
  name: string;
  /** Unit square -> original bounds on the page. */
  box: Mat;
  /** Page position that X/Y fields are measured from. */
  origin: { x: number; y: number };
  pictures: Picture[];
  /** Layers that cannot become vectors (images, video, widgets). */
  bitmapCount: number;
  /** Set when an earlier result is being edited. */
  editing: { state: TransformState; options: Options } | null;
}

export type ToUi =
  | { type: 'selection'; info: SelectionInfo }
  | { type: 'empty'; message: string }
  | { type: 'loading' }
  | { type: 'setup'; tool: Tool; options: Options }
  | { type: 'raster'; job: number; picture: Picture; pre: Mat | null; box: Mat; state: TransformState; resolution: number }
  | { type: 'finished'; error?: string };

export type ToMain =
  | { type: 'ready' }
  | { type: 'apply'; token: number; state: TransformState; options: Options; close: boolean }
  | { type: 'rastered'; job: number; picture?: Picture; error?: string }
  | { type: 'restore' }
  | { type: 'resize'; w: number; h: number }
  | { type: 'close' };
