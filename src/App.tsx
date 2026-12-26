import { useEffect, useMemo, useRef, useState } from 'react'
import { CameraView } from './components/CameraView'
import { CropEditor } from './components/CropEditor'
import { DocumentWorkspace } from './components/DocumentWorkspace'
import { InstallAppModal } from './components/InstallAppModal'
import { ScanReviewSheet } from './components/ScanReviewSheet'
import { SessionsHome } from './components/SessionsHome'
import type {
  DocumentCategory,
  PageSizeOption,
  Quad,
  RotationDegrees,
  ScanSession,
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
import { loadSavedSessions, saveSessions } from './utils/storage'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

type AppView =
  | { mode: 'home' }
  | { mode: 'session'; sessionId: string }
  | { mode: 'camera'; sessionId: string }
  | {
      mode: 'review'
      sessionId: string
      originalUrl: string
      processedUrl: string
      quad: Quad
    }
  | {
      mode: 'editor'
      sessionId: string
      originalUrl: string
      editingPageId?: string
      initialQuad?: Quad
      initialRotation?: RotationDegrees
    }

interface ToastState {
  message: string
  tone: 'info' | 'success' | 'error'
  undoAction?: () => void
}

function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false
  const mq = window.matchMedia?.('(display-mode: standalone)').matches
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true
  return Boolean(mq || iosStandalone)
}

export default function App() {
  const [sessions, setSessions] = useState<ScanSession[]>([])
  const [hydrated, setHydrated] = useState(false)
  const [view, setView] = useState<AppView>({ mode: 'home' })
  const [isExporting, setIsExporting] = useState(false)
  const [isImporting, setIsImporting] = useState(false)
  const [toast, setToast] = useState<ToastState | null>(null)
  const [canNativeShare] = useState<boolean>(() => canShareFiles())
  const [aiStatus, setAiStatus] = useState<AiStatus>('idle')
  const [aiModel, setAiModel] = useState<AiModelName>('lcnet')
  const [openCvStatus, setOpenCvStatus] = useState<OpenCvStatus>('idle')
  const [showInstallModal, setShowInstallModal] = useState(false)
  const [isStandalone, setIsStandalone] = useState<boolean>(() => isRunningStandalone())
  const deferredInstallRef = useRef<BeforeInstallPromptEvent | null>(null)

  // Listen for Android/Chrome PWA install prompt
  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault()
      deferredInstallRef.current = e as BeforeInstallPromptEvent
    }
    const onInstalled = () => {
      deferredInstallRef.current = null
      setIsStandalone(true)
      setShowInstallModal(false)
      showToast('Đã đưa CSScanner ra màn hình chính!', 'success')
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  // Staged WASM loading: AI DocAligner first, then OpenCV
  useEffect(() => {
    const unsubAi = subscribeAiStatus((st, model) => {
      setAiStatus(st)
      setAiModel(model)
    })
    const unsubCv = subscribeOpenCvStatus(setOpenCvStatus)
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

  useEffect(() => {
    if (!toast) return
    const ms = toast.undoAction ? 4500 : 2500
    const t = window.setTimeout(() => setToast(null), ms)
    return () => window.clearTimeout(t)
  }, [toast])

  // Load local scan sessions from IndexedDB on startup
  useEffect(() => {
    loadSavedSessions().then((saved) => {
      setSessions(saved)
      setHydrated(true)
    })
  }, [])

  // Debounced persist to IndexedDB so typing filenames stays 60fps smooth
  useEffect(() => {
    if (!hydrated) return
    const timer = window.setTimeout(() => {
      void saveSessions(sessions)
    }, 220)
    return () => window.clearTimeout(timer)
  }, [sessions, hydrated])

  const activeSession = useMemo(() => {
    if (view.mode === 'home') return null
    return sessions.find((s) => s.id === view.sessionId) ?? null
  }, [sessions, view])

  const updateSession = (
    sessionId: string,
    updater: (session: ScanSession) => ScanSession
  ) => {
    setSessions((prev) =>
      prev.map((s) =>
        s.id === sessionId ? { ...updater(s), updatedAt: Date.now() } : s
      )
    )
  }

  const createSession = (category: DocumentCategory): ScanSession => {
    const now = Date.now()
    const created: ScanSession = {
      id: crypto.randomUUID(),
      name: formatDefaultDocName(),
      category,
      pageSize: 'a4',
      pages: [],
      createdAt: now,
      updatedAt: now,
    }
    setSessions((prev) => [created, ...prev])
    return created
  }

  const cleanupEmptySession = (sessionId: string) => {
    setSessions((prev) => prev.filter((s) => !(s.id === sessionId && s.pages.length === 0)))
  }

  const yieldForPaint = () =>
    new Promise<void>((resolve) =>
      window.requestAnimationFrame(() => window.setTimeout(resolve, 16))
    )

  const handleTriggerInstall = async () => {
    const promptEvent = deferredInstallRef.current
    if (promptEvent) {
      await promptEvent.prompt()
      const choice = await promptEvent.userChoice
      if (choice.outcome === 'accepted') {
        deferredInstallRef.current = null
      }
      return
    }
    setShowInstallModal(true)
  }

  const handleHardReload = async () => {
    try {
      if ('caches' in window) {
        const keys = await caches.keys()
        await Promise.all(keys.map((k) => caches.delete(k)))
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations()
        await Promise.all(regs.map((r) => r.update().catch(() => {})))
      }
    } finally {
      window.location.reload()
    }
  }

  const handleStartNewScan = (category: DocumentCategory) => {
    const created = createSession(category)
    setView({ mode: 'camera', sessionId: created.id })
  }

  const handleCameraCapture = async (
    sessionId: string,
    rawDataUrl: string,
    lockedQuad?: Quad | null
  ) => {
    setIsImporting(true)
    await yieldForPaint()
    try {
      let quad: Quad
      if (lockedQuad) {
        // Instant path: reuse AI quad already locked on camera (skips 2nd AI run!)
        quad = lockedQuad
      } else {
        await waitAiBrief(4500)
        const img = await loadImage(rawDataUrl)
        const res = await detectDocumentQuadBestAsync(img)
        quad = res.quad
      }
      const processedUrl = await renderProcessedPage(
        rawDataUrl,
        quad,
        'magic',
        0,
        1500
      )
      setView({
        mode: 'review',
        sessionId,
        originalUrl: rawDataUrl,
        processedUrl,
        quad,
      })
    } catch {
      setView({ mode: 'session', sessionId })
      showToast('Không thể xử lý ảnh từ camera. Vui lòng thử lại.', 'error')
    } finally {
      setIsImporting(false)
    }
  }

  const handlePickFilesIntoSession = async (
    sessionId: string,
    fileList: FileList
  ) => {
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'))
    if (files.length === 0) {
      showToast('Vui lòng chọn tệp hình ảnh (JPG, PNG, HEIC, WebP).', 'error')
      return
    }

    setIsImporting(true)
    setView({ mode: 'session', sessionId })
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
      updateSession(sessionId, (s) => ({
        ...s,
        pages: [...s.pages, ...added],
      }))
      showToast(
        added.length === 1
          ? 'Đã cắt A4 & làm nét Magic xong!'
          : `Đã cắt & làm nét Magic ${added.length} trang!`,
        'success'
      )
    } catch {
      showToast('Có lỗi khi xử lý ảnh đã chọn.', 'error')
    } finally {
      setIsImporting(false)
    }
  }

  const handlePickFilesNewSession = (
    files: FileList,
    category: DocumentCategory
  ) => {
    const created = createSession(category)
    void handlePickFilesIntoSession(created.id, files)
  }

  const commitReviewPage = (
    result: {
      processedUrl: string
      quad: Quad
      rotation: RotationDegrees
    },
    nextMode: 'camera' | 'session'
  ) => {
    if (view.mode !== 'review') return
    const newPage: ScannedPage = {
      id: crypto.randomUUID(),
      originalUrl: view.originalUrl,
      processedUrl: result.processedUrl,
      quad: result.quad,
      filter: 'magic',
      rotation: result.rotation,
      createdAt: Date.now(),
    }
    updateSession(view.sessionId, (s) => ({
      ...s,
      pages: [...s.pages, newPage],
    }))
    setView({ mode: nextMode, sessionId: view.sessionId })
    if (nextMode === 'session') {
      showToast('Đã lưu trang vào phiên scan!', 'success')
    }
  }

  const handleConfirmEditor = (result: {
    processedUrl: string
    quad: Quad
    rotation: RotationDegrees
  }) => {
    if (view.mode !== 'editor') return
    if (view.editingPageId) {
      updateSession(view.sessionId, (s) => ({
        ...s,
        pages: s.pages.map((p) =>
          p.id === view.editingPageId
            ? {
                ...p,
                processedUrl: result.processedUrl,
                quad: result.quad,
                filter: 'magic',
                rotation: result.rotation,
              }
            : p
        ),
      }))
      showToast('Đã cập nhật 4 góc trang tài liệu.', 'success')
    } else {
      const newPage: ScannedPage = {
        id: crypto.randomUUID(),
        originalUrl: view.originalUrl,
        processedUrl: result.processedUrl,
        quad: result.quad,
        filter: 'magic',
        rotation: result.rotation,
        createdAt: Date.now(),
      }
      updateSession(view.sessionId, (s) => ({
        ...s,
        pages: [...s.pages, newPage],
      }))
      showToast('Đã thêm trang mới vào phiên scan.', 'success')
    }
    setView({ mode: 'session', sessionId: view.sessionId })
  }

  const handleQuickRotatePage = async (sessionId: string, pageId: string) => {
    const session = sessions.find((s) => s.id === sessionId)
    const target = session?.pages.find((p) => p.id === pageId)
    if (!target) return
    const nextRotation = ((target.rotation + 90) % 360) as RotationDegrees
    try {
      const processedUrl = await renderProcessedPage(
        target.originalUrl,
        target.quad,
        'magic',
        nextRotation,
        1600
      )
      updateSession(sessionId, (s) => ({
        ...s,
        pages: s.pages.map((p) =>
          p.id === pageId ? { ...p, rotation: nextRotation, processedUrl } : p
        ),
      }))
    } catch {
      showToast('Không thể xoay trang này.', 'error')
    }
  }

  const handleMovePage = (sessionId: string, index: number, direction: -1 | 1) => {
    updateSession(sessionId, (s) => {
      const targetIndex = index + direction
      if (targetIndex < 0 || targetIndex >= s.pages.length) return s
      const next = [...s.pages]
      const [item] = next.splice(index, 1)
      next.splice(targetIndex, 0, item)
      return { ...s, pages: next }
    })
  }

  const handleDeletePage = (sessionId: string, pageId: string) => {
    const session = sessions.find((s) => s.id === sessionId)
    if (!session) return
    const idx = session.pages.findIndex((p) => p.id === pageId)
    if (idx === -1) return
    const removed = session.pages[idx]

    updateSession(sessionId, (s) => ({
      ...s,
      pages: s.pages.filter((p) => p.id !== pageId),
    }))

    showToast('Đã xóa 1 trang.', 'info', () => {
      updateSession(sessionId, (s) => {
        if (s.pages.some((p) => p.id === removed.id)) return s
        const next = [...s.pages]
        next.splice(Math.min(idx, next.length), 0, removed)
        return { ...s, pages: next }
      })
      setToast(null)
    })
  }

  const handleDeleteSession = (sessionId: string) => {
    const idx = sessions.findIndex((s) => s.id === sessionId)
    if (idx === -1) return
    const removed = sessions[idx]
    setSessions((prev) => prev.filter((s) => s.id !== sessionId))
    if (view.mode !== 'home' && view.sessionId === sessionId) {
      setView({ mode: 'home' })
    }
    showToast(`Đã xóa "${removed.name}".`, 'info', () => {
      setSessions((prev) => {
        if (prev.some((s) => s.id === removed.id)) return prev
        const next = [...prev]
        next.splice(Math.min(idx, next.length), 0, removed)
        return next
      })
      setToast(null)
    })
  }

  const handleDownloadPdf = async (session: ScanSession) => {
    if (session.pages.length === 0 || isExporting) return
    setIsExporting(true)
    try {
      const { blob, filename, sizeBytes } = await generatePdfBlob(
        session.pages,
        session.name,
        session.pageSize
      )
      downloadPdfBlob(blob, filename)
      showToast(`Đã tải ${filename} (${formatBytes(sizeBytes)}).`, 'success')
    } catch {
      showToast('Có lỗi khi tạo file PDF. Vui lòng thử lại.', 'error')
    } finally {
      setIsExporting(false)
    }
  }

  const handleSharePdf = async (session: ScanSession) => {
    if (session.pages.length === 0 || isExporting) return
    setIsExporting(true)
    try {
      const { blob, filename, sizeBytes } = await generatePdfBlob(
        session.pages,
        session.name,
        session.pageSize
      )
      const result = await sharePdfFile(blob, filename)
      if (result === 'shared') {
        showToast(`Đã gửi ${filename} (${formatBytes(sizeBytes)})!`, 'success')
      } else if (result === 'unsupported') {
        downloadPdfBlob(blob, filename)
        showToast(`Đã tải ${filename} về máy để bạn gửi sang app khác.`, 'info')
      }
    } catch {
      showToast('Không thể chia sẻ file PDF lúc này.', 'error')
    } finally {
      setIsExporting(false)
    }
  }

  return (
    <>
      {view.mode === 'home' && (
        <SessionsHome
          sessions={sessions}
          aiStatus={aiStatus}
          aiModel={aiModel}
          openCvStatus={openCvStatus}
          showInstallBtn={!isStandalone}
          onTriggerInstall={handleTriggerInstall}
          onHardReload={() => void handleHardReload()}
          onStartNewScan={handleStartNewScan}
          onPickFilesNewSession={handlePickFilesNewSession}
          onOpenSession={(sessionId) => setView({ mode: 'session', sessionId })}
          onRenameSession={(sessionId, newName) =>
            updateSession(sessionId, (s) => ({ ...s, name: newName }))
          }
          onDeleteSession={handleDeleteSession}
        />
      )}

      {view.mode === 'camera' && (
        <CameraView
          onCapture={(url, lockedQuad) =>
            void handleCameraCapture(view.sessionId, url, lockedQuad)
          }
          onPickFiles={(files) => void handlePickFilesIntoSession(view.sessionId, files)}
          onClose={() => {
            const cur = sessions.find((s) => s.id === view.sessionId)
            if (!cur || cur.pages.length === 0) {
              cleanupEmptySession(view.sessionId)
              setView({ mode: 'home' })
            } else {
              setView({ mode: 'session', sessionId: view.sessionId })
            }
          }}
          pageCount={activeSession?.pages.length ?? 0}
        />
      )}

      {view.mode === 'review' && (
        <ScanReviewSheet
          originalUrl={view.originalUrl}
          initialProcessedUrl={view.processedUrl}
          quad={view.quad}
          pageNumber={(activeSession?.pages.length ?? 0) + 1}
          onRetake={() => setView({ mode: 'camera', sessionId: view.sessionId })}
          onEditCorners={({ quad, rotation }) =>
            setView({
              mode: 'editor',
              sessionId: view.sessionId,
              originalUrl: view.originalUrl,
              initialQuad: quad,
              initialRotation: rotation,
            })
          }
          onSaveAndContinue={(res) => commitReviewPage(res, 'camera')}
          onSaveAndFinish={(res) => commitReviewPage(res, 'session')}
        />
      )}

      {view.mode === 'editor' && (
        <CropEditor
          originalUrl={view.originalUrl}
          initialQuad={view.initialQuad}
          initialRotation={view.initialRotation}
          onCancel={() => {
            const cur = sessions.find((s) => s.id === view.sessionId)
            if (!cur || cur.pages.length === 0) {
              cleanupEmptySession(view.sessionId)
              setView({ mode: 'home' })
            } else {
              setView({ mode: 'session', sessionId: view.sessionId })
            }
          }}
          onConfirm={handleConfirmEditor}
        />
      )}

      {view.mode === 'session' && activeSession && (
        <DocumentWorkspace
          session={activeSession}
          isExporting={isExporting}
          canNativeShare={canNativeShare}
          onBack={() => {
            if (activeSession.pages.length === 0) {
              cleanupEmptySession(activeSession.id)
            }
            setView({ mode: 'home' })
          }}
          onChangeDocName={(name) =>
            updateSession(activeSession.id, (s) => ({ ...s, name }))
          }
          onChangeCategory={(category) =>
            updateSession(activeSession.id, (s) => ({ ...s, category }))
          }
          onChangePageSize={(pageSize: PageSizeOption) =>
            updateSession(activeSession.id, (s) => ({ ...s, pageSize }))
          }
          onOpenCamera={() =>
            setView({ mode: 'camera', sessionId: activeSession.id })
          }
          onPickFiles={(files) =>
            void handlePickFilesIntoSession(activeSession.id, files)
          }
          onEditPage={(page) =>
            setView({
              mode: 'editor',
              sessionId: activeSession.id,
              originalUrl: page.originalUrl,
              editingPageId: page.id,
              initialQuad: page.quad,
              initialRotation: page.rotation,
            })
          }
          onQuickRotatePage={(pageId) =>
            void handleQuickRotatePage(activeSession.id, pageId)
          }
          onMovePage={(index, dir) =>
            handleMovePage(activeSession.id, index, dir)
          }
          onDeletePage={(pageId) => handleDeletePage(activeSession.id, pageId)}
          onDeleteSession={() => handleDeleteSession(activeSession.id)}
          onSharePdf={() => void handleSharePdf(activeSession)}
          onDownloadPdf={() => void handleDownloadPdf(activeSession)}
        />
      )}

      {showInstallModal && (
        <InstallAppModal onClose={() => setShowInstallModal(false)} />
      )}

      {isImporting && (
        <div className="global-loading-overlay">
          <div className="loading-card">
            <span className="spinner lg" />
            <p>Đang tự động cắt A4 &amp; làm nét Magic...</p>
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
