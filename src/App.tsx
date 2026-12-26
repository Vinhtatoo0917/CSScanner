import { useEffect, useState } from 'react'
import { CameraView } from './components/CameraView'
import { CropEditor } from './components/CropEditor'
import { DocumentWorkspace } from './components/DocumentWorkspace'
import { ScanReviewSheet } from './components/ScanReviewSheet'
import type {
  FilterType,
  PageSizeOption,
  Quad,
  RotationDegrees,
  ScannedPage,
} from './types'
import {
  initAiDetector,
  subscribeAiStatus,
  waitAiBrief,
  type AiModelName,
  type AiStatus,
} from './utils/aiDetector'
import {
  detectDocumentQuadBestAsync,
  loadImage,
  normalizeSourceImage,
  renderProcessedPage,
} from './utils/imageProcessor'
import {
  initOpenCv,
  subscribeOpenCvStatus,
  type OpenCvStatus,
} from './utils/opencvEngine'
import {
  canShareFiles,
  downloadPdfBlob,
  formatBytes,
  formatDefaultDocName,
  generatePdfBlob,
  sharePdfFile,
} from './utils/pdfExporter'
import { loadSavedPages, savePages } from './utils/storage'

type AppView =
  | { mode: 'workspace' }
  | { mode: 'camera' }
  | {
      mode: 'review'
      originalUrl: string
      processedUrl: string
      quad: Quad
      filter: FilterType
    }
  | {
      mode: 'editor'
      originalUrl: string
      editingPageId?: string
      initialQuad?: Quad
      initialFilter?: FilterType
      initialRotation?: RotationDegrees
    }

interface ToastState {
  message: string
  tone: 'info' | 'success' | 'error'
  undoAction?: () => void
}

const FILTER_PREF_KEY = 'csscanner-preferred-filter'

function readPreferredFilter(): FilterType {
  try {
    const saved = localStorage.getItem(FILTER_PREF_KEY)
    if (saved === 'magic' || saved === 'bw' || saved === 'grayscale' || saved === 'original') {
      return saved
    }
  } catch {
    // ignore storage errors
  }
  return 'magic'
}

export default function App() {
  const [pages, setPages] = useState<ScannedPage[]>([])
  const [hydrated, setHydrated] = useState(false)
  const [docName, setDocName] = useState<string>(() => formatDefaultDocName())
  const [pageSize, setPageSize] = useState<PageSizeOption>('a4')
  const [preferredFilter, setPreferredFilter] = useState<FilterType>(() =>
    readPreferredFilter()
  )
  const [view, setView] = useState<AppView>({ mode: 'workspace' })
  const [isExporting, setIsExporting] = useState(false)
  const [isImporting, setIsImporting] = useState(false)
  const [toast, setToast] = useState<ToastState | null>(null)
  const [canNativeShare] = useState<boolean>(() => canShareFiles())
  const [aiStatus, setAiStatus] = useState<AiStatus>('idle')
  const [aiModel, setAiModel] = useState<AiModelName>('fastvit')
  const [openCvStatus, setOpenCvStatus] = useState<OpenCvStatus>('idle')

  useEffect(() => {
    const unsubAi = subscribeAiStatus((st, model) => {
      setAiStatus(st)
      setAiModel(model)
    })
    const unsubCv = subscribeOpenCvStatus(setOpenCvStatus)
    // Staged WASM loading: load AI DocAligner first, then OpenCV so mobile RAM & CPU stay smooth
    void initAiDetector().finally(() => {
      void initOpenCv()
    })
    return () => {
      unsubAi()
      unsubCv()
    }
  }, [])

  const showToast = (
    message: string,
    tone: ToastState['tone'] = 'info',
    undoAction?: () => void
  ) => {
    setToast({ message, tone, undoAction })
  }

  const rememberFilter = (next: FilterType) => {
    setPreferredFilter(next)
    try {
      localStorage.setItem(FILTER_PREF_KEY, next)
    } catch {
      // ignore storage errors
    }
  }

  useEffect(() => {
    if (!toast) return
    const ms = toast.undoAction ? 4500 : 2600
    const t = window.setTimeout(() => setToast(null), ms)
    return () => window.clearTimeout(t)
  }, [toast])

  // Load saved pages from IndexedDB on startup
  useEffect(() => {
    loadSavedPages().then((saved) => {
      if (saved.length > 0) {
        setPages(saved)
      }
      setHydrated(true)
    })
  }, [])

  // Persist pages whenever they change
  useEffect(() => {
    if (!hydrated) return
    savePages(pages)
  }, [pages, hydrated])

  const yieldForPaint = () =>
    new Promise<void>((resolve) =>
      window.requestAnimationFrame(() => window.setTimeout(resolve, 16))
    )

  const handleCameraCapture = async (rawDataUrl: string) => {
    setIsImporting(true)
    await yieldForPaint()
    try {
      await waitAiBrief(4500)
      const img = await loadImage(rawDataUrl)
      const { quad } = await detectDocumentQuadBestAsync(img)
      const processedUrl = await renderProcessedPage(
        rawDataUrl,
        quad,
        preferredFilter,
        0,
        1600
      )
      setView({
        mode: 'review',
        originalUrl: rawDataUrl,
        processedUrl,
        quad,
        filter: preferredFilter,
      })
    } catch {
      setView({ mode: 'workspace' })
      showToast('Không thể xử lý ảnh từ camera. Vui lòng thử lại.', 'error')
    } finally {
      setIsImporting(false)
    }
  }

  const commitReviewPage = (
    result: {
      processedUrl: string
      quad: Quad
      filter: FilterType
      rotation: RotationDegrees
    },
    nextMode: 'camera' | 'workspace'
  ) => {
    if (view.mode !== 'review') return
    rememberFilter(result.filter)
    const newPage: ScannedPage = {
      id: crypto.randomUUID(),
      originalUrl: view.originalUrl,
      processedUrl: result.processedUrl,
      quad: result.quad,
      filter: result.filter,
      rotation: result.rotation,
      createdAt: Date.now(),
    }
    setPages((prev) => [...prev, newPage])
    setView({ mode: nextMode })
    if (nextMode === 'workspace') {
      showToast('Đã lưu trang tài liệu — sẵn sàng xuất PDF!', 'success')
    }
  }

  const handlePickFiles = async (fileList: FileList) => {
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'))
    if (files.length === 0) {
      showToast('Vui lòng chọn tệp hình ảnh (JPG, PNG, HEIC, WebP).', 'error')
      return
    }

    setIsImporting(true)
    setView({ mode: 'workspace' })
    await yieldForPaint()
    try {
      await waitAiBrief(4500)
      const added: ScannedPage[] = []
      for (const file of files) {
        const normalized = await normalizeSourceImage(file, 1800)
        const img = await loadImage(normalized)
        const { quad } = await detectDocumentQuadBestAsync(img)
        const processedUrl = await renderProcessedPage(
          normalized,
          quad,
          preferredFilter,
          0,
          1600
        )
        added.push({
          id: crypto.randomUUID(),
          originalUrl: normalized,
          processedUrl,
          quad,
          filter: preferredFilter,
          rotation: 0,
          createdAt: Date.now(),
        })
      }
      setPages((prev) => [...prev, ...added])
      setView({ mode: 'workspace' })
      showToast(
        added.length === 1
          ? 'Đã tự động cắt & làm nét ảnh! Bấm "Sửa" nếu muốn chỉnh lại 4 góc hoặc bộ lọc.'
          : `Đã tự động cắt & làm nét ${added.length} trang! Sẵn sàng xuất PDF.`,
        'success'
      )
    } catch {
      showToast('Có lỗi khi xử lý ảnh đã chọn.', 'error')
    } finally {
      setIsImporting(false)
    }
  }

  const handleConfirmEditor = (result: {
    processedUrl: string
    quad: Quad
    filter: FilterType
    rotation: RotationDegrees
  }) => {
    if (view.mode !== 'editor') return

    if (view.editingPageId) {
      setPages((prev) =>
        prev.map((p) =>
          p.id === view.editingPageId
            ? {
                ...p,
                processedUrl: result.processedUrl,
                quad: result.quad,
                filter: result.filter,
                rotation: result.rotation,
              }
            : p
        )
      )
      showToast('Đã cập nhật trang tài liệu.', 'success')
    } else {
      const newPage: ScannedPage = {
        id: crypto.randomUUID(),
        originalUrl: view.originalUrl,
        processedUrl: result.processedUrl,
        quad: result.quad,
        filter: result.filter,
        rotation: result.rotation,
        createdAt: Date.now(),
      }
      setPages((prev) => [...prev, newPage])
      showToast('Đã thêm trang mới vào tài liệu.', 'success')
    }

    setView({ mode: 'workspace' })
  }

  const handleQuickRotatePage = async (pageId: string) => {
    const target = pages.find((p) => p.id === pageId)
    if (!target) return
    const nextRotation = ((target.rotation + 90) % 360) as RotationDegrees
    try {
      const processedUrl = await renderProcessedPage(
        target.originalUrl,
        target.quad,
        target.filter,
        nextRotation,
        1550
      )
      setPages((prev) =>
        prev.map((p) =>
          p.id === pageId ? { ...p, rotation: nextRotation, processedUrl } : p
        )
      )
    } catch {
      showToast('Không thể xoay trang này.', 'error')
    }
  }

  const handleMovePage = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction
    if (targetIndex < 0 || targetIndex >= pages.length) return
    setPages((prev) => {
      const next = [...prev]
      const [item] = next.splice(index, 1)
      next.splice(targetIndex, 0, item)
      return next
    })
  }

  const handleDeletePage = (pageId: string) => {
    const idx = pages.findIndex((p) => p.id === pageId)
    if (idx === -1) return
    const removed = pages[idx]
    setPages((prev) => prev.filter((p) => p.id !== pageId))
    showToast('Đã xóa 1 trang.', 'info', () => {
      setPages((prev) => {
        if (prev.some((p) => p.id === removed.id)) return prev
        const next = [...prev]
        next.splice(Math.min(idx, next.length), 0, removed)
        return next
      })
      setToast(null)
    })
  }

  const handleClearAll = () => {
    if (pages.length === 0) return
    if (window.confirm('Bạn muốn xóa tất cả các trang hiện tại để tạo tài liệu mới?')) {
      setPages([])
      setDocName(formatDefaultDocName())
      showToast('Đã tạo phiên quét mới.', 'info')
    }
  }

  const handleDownloadPdf = async () => {
    if (pages.length === 0 || isExporting) return
    setIsExporting(true)
    try {
      const { blob, filename, sizeBytes } = await generatePdfBlob(
        pages,
        docName,
        pageSize
      )
      downloadPdfBlob(blob, filename)
      showToast(`Đã tải xuống ${filename} (${formatBytes(sizeBytes)}).`, 'success')
    } catch {
      showToast('Có lỗi khi tạo file PDF. Vui lòng thử lại.', 'error')
    } finally {
      setIsExporting(false)
    }
  }

  const handleSharePdf = async () => {
    if (pages.length === 0 || isExporting) return
    setIsExporting(true)
    try {
      const { blob, filename, sizeBytes } = await generatePdfBlob(
        pages,
        docName,
        pageSize
      )
      const result = await sharePdfFile(blob, filename)
      if (result === 'shared') {
        showToast(`Đã gửi ${filename} (${formatBytes(sizeBytes)}) thành công!`, 'success')
      } else if (result === 'unsupported') {
        // Fallback: download the PDF so the user can attach it anywhere
        downloadPdfBlob(blob, filename)
        showToast(
          `Trình duyệt máy tính không hỗ trợ chia sẻ trực tiếp — đã tải ${filename} về máy để bạn gửi sang app khác.`,
          'info'
        )
      }
    } catch {
      showToast('Không thể chia sẻ file PDF lúc này.', 'error')
    } finally {
      setIsExporting(false)
    }
  }

  return (
    <>
      {view.mode === 'camera' && (
        <CameraView
          onCapture={handleCameraCapture}
          onPickFiles={handlePickFiles}
          onClose={() => setView({ mode: 'workspace' })}
          pageCount={pages.length}
        />
      )}

      {view.mode === 'review' && (
        <ScanReviewSheet
          originalUrl={view.originalUrl}
          initialProcessedUrl={view.processedUrl}
          quad={view.quad}
          initialFilter={view.filter}
          pageNumber={pages.length + 1}
          onRetake={() => setView({ mode: 'camera' })}
          onEditCorners={({ quad, filter, rotation }) =>
            setView({
              mode: 'editor',
              originalUrl: view.originalUrl,
              initialQuad: quad,
              initialFilter: filter,
              initialRotation: rotation,
            })
          }
          onSaveAndContinue={(res) => commitReviewPage(res, 'camera')}
          onSaveAndFinish={(res) => commitReviewPage(res, 'workspace')}
        />
      )}

      {view.mode === 'editor' && (
        <CropEditor
          originalUrl={view.originalUrl}
          initialQuad={view.initialQuad}
          initialFilter={view.initialFilter}
          initialRotation={view.initialRotation}
          isEditingExisting={Boolean(view.editingPageId)}
          onCancel={() => setView({ mode: 'workspace' })}
          onConfirm={handleConfirmEditor}
        />
      )}

      {view.mode === 'workspace' && (
        <DocumentWorkspace
          pages={pages}
          docName={docName}
          pageSize={pageSize}
          isExporting={isExporting}
          canNativeShare={canNativeShare}
          aiStatus={aiStatus}
          aiModel={aiModel}
          openCvStatus={openCvStatus}
          onChangeDocName={setDocName}
          onChangePageSize={setPageSize}
          onOpenCamera={() => setView({ mode: 'camera' })}
          onPickFiles={handlePickFiles}
          onEditPage={(page) =>
            setView({
              mode: 'editor',
              originalUrl: page.originalUrl,
              editingPageId: page.id,
              initialQuad: page.quad,
              initialFilter: page.filter,
              initialRotation: page.rotation,
            })
          }
          onQuickRotatePage={handleQuickRotatePage}
          onMovePage={handleMovePage}
          onDeletePage={handleDeletePage}
          onClearAll={handleClearAll}
          onSharePdf={handleSharePdf}
          onDownloadPdf={handleDownloadPdf}
        />
      )}

      {isImporting && (
        <div className="global-loading-overlay">
          <div className="loading-card">
            <span className="spinner lg" />
            <p>Đang tự động cắt &amp; làm nét tài liệu...</p>
          </div>
        </div>
      )}

      {toast && (
        <div className={`toast-banner ${toast.tone}`} role="status">
          <span onClick={() => setToast(null)}>{toast.message}</span>
          {toast.undoAction && (
            <button
              type="button"
              className="toast-undo-btn"
              onClick={toast.undoAction}
            >
              Hoàn tác
            </button>
          )}
        </div>
      )}
    </>
  )
}
