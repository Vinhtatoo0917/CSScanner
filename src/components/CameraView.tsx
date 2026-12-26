import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  Camera,
  ImagePlus,
  RefreshCw,
  ScanLine,
  X,
  Zap,
  ZapOff,
} from 'lucide-react'
import type { Quad } from '../types'
import {
  DEFAULT_INSET_QUAD,
  detectDocumentQuadLive,
} from '../utils/imageProcessor'

interface CameraViewProps {
  onCapture: (dataUrl: string, detectedQuad: Quad) => void
  onPickFiles: (files: FileList) => void
  onClose: () => void
  pageCount: number
}

function getVisibleVideoRoi(
  video: HTMLVideoElement,
  viewport: HTMLElement
): { sx: number; sy: number; sw: number; sh: number } {
  const vw = video.videoWidth
  const vh = video.videoHeight
  const cw = viewport.clientWidth || vw
  const ch = viewport.clientHeight || vh

  const videoAspect = vw / vh
  const boxAspect = cw / ch

  if (videoAspect > boxAspect) {
    const sw = vh * boxAspect
    return { sx: (vw - sw) / 2, sy: 0, sw, sh: vh }
  }
  const sh = vw / boxAspect
  return { sx: 0, sy: (vh - sh) / 2, sw: vw, sh }
}

function lerpQuad(prev: Quad, next: Quad, alpha: number): Quad {
  return [
    {
      x: prev[0].x + (next[0].x - prev[0].x) * alpha,
      y: prev[0].y + (next[0].y - prev[0].y) * alpha,
    },
    {
      x: prev[1].x + (next[1].x - prev[1].x) * alpha,
      y: prev[1].y + (next[1].y - prev[1].y) * alpha,
    },
    {
      x: prev[2].x + (next[2].x - prev[2].x) * alpha,
      y: prev[2].y + (next[2].y - prev[2].y) * alpha,
    },
    {
      x: prev[3].x + (next[3].x - prev[3].x) * alpha,
      y: prev[3].y + (next[3].y - prev[3].y) * alpha,
    },
  ]
}

export function CameraView({
  onCapture,
  onPickFiles,
  onClose,
  pageCount,
}: CameraViewProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const nativeCamInputRef = useRef<HTMLInputElement | null>(null)
  const liveQuadRef = useRef<Quad>(DEFAULT_INSET_QUAD)

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment')
  const [torchOn, setTorchOn] = useState(false)
  const [torchSupported, setTorchSupported] = useState(false)
  const [cameraReady, setCameraReady] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [shutterFlash, setShutterFlash] = useState(false)
  const [liveQuad, setLiveQuad] = useState<Quad>(DEFAULT_INSET_QUAD)
  const [docDetected, setDocDetected] = useState(false)

  useEffect(() => {
    let cancelled = false

    async function startCamera() {
      setCameraReady(false)
      setCameraError(null)
      setTorchOn(false)
      setTorchSupported(false)
      setDocDetected(false)
      liveQuadRef.current = DEFAULT_INSET_QUAD
      setLiveQuad(DEFAULT_INSET_QUAD)

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop())
        streamRef.current = null
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Trình duyệt không hỗ trợ camera trực tiếp (cần chạy qua HTTPS hoặc localhost). Bạn có thể dùng nút "Chụp bằng camera máy" hoặc "Chọn ảnh".'
        )
        return
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        })

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }

        streamRef.current = stream
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          await video.play()
          setCameraReady(true)
        }

        const track = stream.getVideoTracks()[0]
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean
          }
          if (caps.torch) {
            setTorchSupported(true)
          }
        }
      } catch (err) {
        if (cancelled) return
        const msg =
          err instanceof DOMException && err.name === 'NotAllowedError'
            ? 'Bạn chưa cấp quyền truy cập camera cho trình duyệt.'
            : 'Không tìm thấy camera hoặc không thể mở camera trực tiếp trên thiết bị này.'
        setCameraError(msg)
      }
    }

    startCamera()

    return () => {
      cancelled = true
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop())
        streamRef.current = null
      }
    }
  }, [facingMode])

  // Real-time auto-crop detection loop while camera is live
  useEffect(() => {
    if (!cameraReady) return

    let rafId = 0
    let lastTick = 0
    const scratchCanvas = document.createElement('canvas')

    const tick = (now: number) => {
      if (now - lastTick >= 140) {
        lastTick = now
        const video = videoRef.current
        const viewport = viewportRef.current
        if (
          video &&
          viewport &&
          video.readyState >= 2 &&
          video.videoWidth > 0 &&
          video.videoHeight > 0
        ) {
          const roi = getVisibleVideoRoi(video, viewport)
          const res = detectDocumentQuadLive(video, scratchCanvas, roi)
          const smoothed = lerpQuad(
            liveQuadRef.current,
            res.quad,
            res.detected ? 0.35 : 0.2
          )
          liveQuadRef.current = smoothed
          setLiveQuad(smoothed)
          setDocDetected(res.detected)
        }
      }
      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [cameraReady])

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track) return
    try {
      const next = !torchOn
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      })
      setTorchOn(next)
    } catch {
      setTorchSupported(false)
    }
  }

  const handleCapture = () => {
    const video = videoRef.current
    const viewport = viewportRef.current
    if (!video || !viewport || !cameraReady || video.videoWidth === 0) return

    setShutterFlash(true)
    setTimeout(() => setShutterFlash(false), 160)

    // Capture exact visible ROI so liveQuad aligns 1:1 with the captured frame
    const roi = getVisibleVideoRoi(video, viewport)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(roi.sw)
    canvas.height = Math.round(roi.sh)
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.drawImage(
      video,
      roi.sx,
      roi.sy,
      roi.sw,
      roi.sh,
      0,
      0,
      canvas.width,
      canvas.height
    )
    const dataUrl = canvas.toDataURL('image/jpeg', 0.94)
    const snapshotQuad: Quad = [
      { ...liveQuadRef.current[0] },
      { ...liveQuadRef.current[1] },
      { ...liveQuadRef.current[2] },
      { ...liveQuadRef.current[3] },
    ]
    onCapture(dataUrl, snapshotQuad)
  }

  const polygonPoints = liveQuad
    .map((p) => `${p.x * 100},${p.y * 100}`)
    .join(' ')

  return (
    <div className="camera-screen">
      <header className="camera-topbar">
        <button
          type="button"
          className="icon-btn dark"
          onClick={onClose}
          aria-label="Đóng camera"
        >
          <X size={22} />
        </button>

        <div className="camera-badge">
          <span className="dot" />
          <span>
            Tự động crop{pageCount > 0 ? ` • ${pageCount} trang` : ''}
          </span>
        </div>

        <div className="camera-top-actions">
          {torchSupported && (
            <button
              type="button"
              className={`icon-btn dark ${torchOn ? 'active' : ''}`}
              onClick={toggleTorch}
              aria-label="Bật/tắt đèn flash"
            >
              {torchOn ? <Zap size={20} /> : <ZapOff size={20} />}
            </button>
          )}
          <button
            type="button"
            className="icon-btn dark"
            onClick={() =>
              setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
            }
            aria-label="Đổi camera"
          >
            <RefreshCw size={20} />
          </button>
        </div>
      </header>

      <div ref={viewportRef} className="camera-viewport">
        {cameraError ? (
          <div className="camera-fallback">
            <AlertCircle size={44} className="fallback-icon" />
            <h3>Không thể mở camera trực tiếp</h3>
            <p>{cameraError}</p>
            <div className="fallback-actions">
              <button
                type="button"
                className="btn primary"
                onClick={() => nativeCamInputRef.current?.click()}
              >
                <Camera size={18} />
                Chụp bằng camera máy
              </button>
              <button
                type="button"
                className="btn secondary"
                onClick={() => fileInputRef.current?.click()}
              >
                <ImagePlus size={18} />
                Chọn ảnh từ thư viện
              </button>
            </div>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              className="camera-video"
              playsInline
              muted
              autoPlay
            />
            {shutterFlash && <div className="shutter-flash" />}

            {/* Real-time Auto-Crop Polygon Overlay */}
            <svg
              className="camera-live-crop-svg"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <defs>
                <mask id="live-cam-crop-mask">
                  <rect x="0" y="0" width="100" height="100" fill="white" />
                  <polygon points={polygonPoints} fill="black" />
                </mask>
              </defs>
              <rect
                x="0"
                y="0"
                width="100"
                height="100"
                fill="rgba(2, 6, 23, 0.45)"
                mask="url(#live-cam-crop-mask)"
              />
              <polygon
                points={polygonPoints}
                fill={
                  docDetected
                    ? 'rgba(16, 185, 129, 0.14)'
                    : 'rgba(16, 185, 129, 0.05)'
                }
                stroke={docDetected ? '#10b981' : '#34d399'}
                strokeWidth={docDetected ? '0.9' : '0.65'}
                strokeDasharray={docDetected ? undefined : '2.2 1.4'}
                vectorEffect="non-scaling-stroke"
              />
              {liveQuad.map((pt, idx) => (
                <circle
                  key={idx}
                  cx={pt.x * 100}
                  cy={pt.y * 100}
                  r="1.3"
                  fill="#10b981"
                  stroke="#ffffff"
                  strokeWidth="0.45"
                />
              ))}
            </svg>

            <div className="camera-status-bar" aria-live="polite">
              <div className={`live-status-pill ${docDetected ? 'detected' : ''}`}>
                <ScanLine size={15} />
                <span>
                  {docDetected
                    ? 'Đã bắt gọn tài liệu — Bấm chụp để cắt & làm nét'
                    : 'Đưa giấy vào khung xanh — Chụp sẽ tự cắt theo khung'}
                </span>
              </div>
            </div>
          </>
        )}
      </div>

      <footer className="camera-controls">
        <button
          type="button"
          className="cam-side-btn"
          onClick={() => fileInputRef.current?.click()}
        >
          <ImagePlus size={22} />
          <span>Thư viện</span>
        </button>

        <button
          type="button"
          className="shutter-btn"
          onClick={handleCapture}
          disabled={!cameraReady}
          aria-label="Chụp và tự động cắt làm nét"
        >
          <span className="shutter-inner" />
        </button>

        <button
          type="button"
          className="cam-side-btn"
          onClick={() => nativeCamInputRef.current?.click()}
        >
          <Camera size={22} />
          <span>Cam máy</span>
        </button>
      </footer>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onPickFiles(e.target.files)
          }
          e.target.value = ''
        }}
      />

      <input
        ref={nativeCamInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onPickFiles(e.target.files)
          }
          e.target.value = ''
        }}
      />
    </div>
  )
}
