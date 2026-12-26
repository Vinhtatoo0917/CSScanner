export interface Point {
  /** Normalized 0..1 relative to image width */
  x: number
  /** Normalized 0..1 relative to image height */
  y: number
}

/** 4 corners in clockwise order: top-left, top-right, bottom-right, bottom-left */
export type Quad = [Point, Point, Point, Point]

export type FilterType = 'magic' | 'bw' | 'grayscale' | 'original'

export type RotationDegrees = 0 | 90 | 180 | 270

export type PageSizeOption = 'a4' | 'fit'

export interface ScannedPage {
  id: string
  /** Downscaled original image data URL (JPEG) for re-editing */
  originalUrl: string
  /** Processed (warped + filtered + rotated) data URL (JPEG) */
  processedUrl: string
  quad: Quad
  filter: FilterType
  rotation: RotationDegrees
  createdAt: number
}
