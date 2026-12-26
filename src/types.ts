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

export type DocumentCategory =
  | 'hoa-don'
  | 'hop-dong'
  | 'giay-to'
  | 'bao-hanh'
  | 'khac'

export const DOCUMENT_CATEGORIES: { id: DocumentCategory; label: string }[] = [
  { id: 'hoa-don', label: 'Hóa đơn' },
  { id: 'hop-dong', label: 'Hợp đồng' },
  { id: 'giay-to', label: 'Giấy tờ' },
  { id: 'bao-hanh', label: 'Bảo hành' },
  { id: 'khac', label: 'Khác' },
]

export interface ScannedPage {
  id: string
  /** Downscaled original image data URL (JPEG) for re-editing */
  originalUrl: string
  /** Processed (warped + Magic LAB + deskewed + rotated) data URL (JPEG) */
  processedUrl: string
  quad: Quad
  filter: FilterType
  rotation: RotationDegrees
  createdAt: number
}

export interface ScanSession {
  id: string
  name: string
  category: DocumentCategory
  pageSize: PageSizeOption
  pages: ScannedPage[]
  createdAt: number
  updatedAt: number
}
