import { useEffect, useState } from 'react'
import { CameraView } from './components/CameraView'
import { CropEditor } from './components/CropEditor'
import { DocumentWorkspace } from './components/DocumentWorkspace'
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
}

export default function App() {
  const [pages, setPages] = useState<ScannedPage[]>([])
  const [hydrated, setHydrated] = useState(false)
  const [docName, setDocName] = useState<string>(() => formatDefaultDocName())
  const [pageSize, setPageSize] = useState<PageSizeOption>('a4')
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

  const showToast = (message: string, tone: ToastState['tone'] = 'info') => {
    setToast({ message, tone })
  }

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 2600)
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
    setView({ mode: 'workspace' })
    await yieldForPaint()
    try {
      await waitAiBrief(4500)
      const img = await loadImage(rawDataUrl)
      const { quad, detected, engine } = await detectDocumentQuadBestAsync(img)
      const processedUrl = await renderProcessedPage(
        rawDataUrl,
        quad,
        'magic',
        0,
        1600
      )
      const newPage: ScannedPage = {
        id: crypto.randomUUID(),
        originalUrl: rawDataUrl,
        processedUrl,
        quad,
        filter: 'magic',
        rotation: 0,
        createdAt: Date.now(),
      }
      setPages((prev) => [...prev, newPage])
      showToast(
        engine === 'ai'
          ? 'AI đã tự động cắt A4 & làm nét xong!'
          : detected
            ? 'Đã tự động cắt A4 & làm nét xong!'
            : 'Đã xử lý xong — bấm "Sửa" nếu cần căn lại góc.',
        'success'
      )
    } catch {
      showToast('Không thể xử lý ảnh từ camera. Vui lòng thử lại.', 'error')
    } finally {
      setIsImporting(false)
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
          'magic',
          0,
          1600
        )
        added.push({
          id: crypto.randomUUID(),
          originalUrl: normalized,
          processedUrl,
          quad,
          filter: 'magic',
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
    setPages((prev) => prev.filter((p) => p.id !== pageId))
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
        <button
          type="button"
          className={`toast-banner ${toast.tone}`}
          role="status"
          onClick={() => setToast(null)}
        >
          {toast.message}
        </button>
      )}
    </>
  )
}
