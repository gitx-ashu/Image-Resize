export type Side = 'front' | 'back';
export type LayoutMode = 'horizontal' | 'vertical' | 'separate' | 'custom';
export type PageSizeId = 'a4' | 'a5' | 'a3' | 'letter' | 'legal' | 'custom';
export type Orientation = 'portrait' | 'landscape';

/** Crop expressed as fractions (0..1) of the source image. */
export interface Crop { x: number; y: number; w: number; h: number }

export interface LoadedImage {
  name: string;
  size: number;
  width: number;
  height: number;
  mime: 'image/jpeg' | 'image/png';
  bitmap: ImageBitmap;
}

export interface CardSettings {
  /** Unrotated card size, millimetres. */
  width: number;
  height: number;
  lockAspect: boolean;
  /** Degrees, clockwise. */
  rotation: number;
  crop: Crop;
  /** Centre position in mm from the page's top-left; used by the custom layout only. */
  cx: number;
  cy: number;
}

export interface DocSettings {
  layout: LayoutMode;
  pageSize: PageSizeId;
  orientation: Orientation;
  customWidth: number;
  customHeight: number;
  margin: number;
  spacing: number;
  alignH: 'start' | 'center' | 'end';
  alignV: 'start' | 'center' | 'end';
  background: string;
  borderWidth: number;
  borderColor: string;
  cutGuides: boolean;
}

/** `side` is a key into the render assets: 'front'/'back' in the ID merger, an item id in the layout editor. */
export interface Placement { side: string; cx: number; cy: number; width: number; height: number; rotation: number }
export interface PageLayout { width: number; height: number; items: Placement[] }

export interface Point { x: number; y: number }
/** Top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Point, Point, Point, Point];
