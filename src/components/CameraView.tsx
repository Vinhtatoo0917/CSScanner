import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  Camera,
  ImagePlus,
  RefreshCw,
  ScanLine,
  Sparkles,
  X,
  Zap,
  ZapOff,
} from 'lucide-react'
import type { Quad } from '../types'
import { detectA4QuadWithAI, isAiReady } from '../utils/aiDetector'

interface CameraViewProps {
  onCapture: (dataUrl: string, lockedQuad?: Quad | null) => void
  onPickFiles: (files: FileList) => void
  onClose: () => void
  pageCount: number
}

function getVisibleVideoRoi(
  video: HTMLVideoElement
): { sx: number; sy: number; sw: number; sh: number } {
  const vw = video.videoWidth
  const vh = video.videoHeight
  const cw = video.clientWidth || vw
  const ch = video.clientHeight || vh

  const coverScale = Math.max(cw / vw, ch / vh)
  const sw = Math.min(vw, cw / coverScale)
  const sh = Math.min(vh, ch / coverScale)
  const sx = Math.max(0, (vw - sw) / 2)
  const sy = Math.max(0, (vh - sh) / 2)

  return { sx, sy, sw, sh }
}

function maxCornerDelta(a: Quad, b: Quad): number {
  let maxD = 0
  for (let i = 0; i < 4; i++) {
    const d = Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y)
    if (d > maxD) maxD = d
  }
  return maxD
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

const STEADY_FRAMES_NEEDED = 2

export function CameraView({
  onCapture,
  onPickFiles,
  onClose,
  pageCount,
}: CameraViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const nativeCamInputRef = useRef<HTMLInputElement | null>(null)
  const capturedLockRef = useRef(false)
  const prevQuadRef = useRef<Quad | null>(null)
  const steadyRef = useRef(0)

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment')
  const [autoCapture, setAutoCapture] = useState(true)
  const [torchOn, setTorchOn] = useState(false)
  const [torchSupported, setTorchSupported] = useState(false)
  const [cameraReady, setCameraReady] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [shutterFlash, setShutterFlash] = useState(false)
  const [liveQuad, setLiveQuad] = useState<Quad | null>(null)
  const [steadyProgress, setSteadyProgress] = useState(0)

  const handleCapture = useCallback(() => {
    const video = videoRef.current
    if (!video || !cameraReady || video.videoWidth === 0 || capturedLockRef.current) {
      return
    }
    capturedLockRef.current = true
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(15)
    }
    setShutterFlash(true)
    setTimeout(() => setShutterFlash(false), 120)

    const roi = getVisibleVideoRoi(video)
    const maxDim = 1800
    const downscale = Math.min(1, maxDim / Math.max(roi.sw, roi.sh))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(100, Math.round(roi.sw * downscale))
    canvas.height = Math.max(100, Math.round(roi.sh * downscale))
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      capturedLockRef.current = false
      return
    }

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
    // Release camera tracks immediately so phone RAM/GPU is free for AI + OpenCV processing
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9)
    // Reuse already-locked AI quad (with tiny 0.5% trim) so App skips a redundant 2nd AI run!
    const locked = prevQuadRef.current
    let trimmedQuad: Quad | null = null
    if (locked) {
      const cx = (locked[0].x + locked[1].x + locked[2].x + locked[3].x) / 4
      const cy = (locked[0].y + locked[1].y + locked[2].y + locked[3].y) / 4
      const inset = 0.005
      trimmedQuad = [
        { x: locked[0].x + (cx - locked[0].x) * inset, y: locked[0].y + (cy - locked[0].y) * inset },
        { x: locked[1].x + (cx - locked[1].x) * inset, y: locked[1].y + (cy - locked[1].y) * inset },
        { x: locked[2].x + (cx - locked[2].x) * inset, y: locked[2].y + (cy - locked[2].y) * inset },
        { x: locked[3].x + (cx - locked[3].x) * inset, y: locked[3].y + (cy - locked[3].y) * inset },
      ]
    }
    onCapture(dataUrl, trimmedQuad)
  }, [cameraReady, onCapture])

  useEffect(() => {
    let cancelled = false
    capturedLockRef.current = false
    prevQuadRef.current = null
    steadyRef.current = 0
    setLiveQuad(null)
    setSteadyProgress(0)

    async function startCamera() {
      setCameraReady(false)
      setCameraError(null)
      setTorchOn(false)
      setTorchSupported(false)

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
            width: { ideal: 2560 },
            height: { ideal: 1440 },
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

  // Live AI DocAligner overlay + Auto-Capture loop
  useEffect(() => {
    if (!cameraReady) return

    let stopped = false
    const probeCanvas = document.createElement('canvas')

    const runLoop = async () => {
      if (stopped || capturedLockRef.current) return
      const video = videoRef.current

      if (
        !document.hidden &&
        video &&
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        video.videoHeight > 0 &&
        isAiReady()
      ) {
        const roi = getVisibleVideoRoi(video)
        const maxSide = 256
        const scale = Math.min(1, maxSide / Math.max(roi.sw, roi.sh))
        const pw = Math.max(64, Math.round(roi.sw * scale))
        const ph = Math.max(64, Math.round(roi.sh * scale))
        if (probeCanvas.width !== pw) probeCanvas.width = pw
        if (probeCanvas.height !== ph) probeCanvas.height = ph

        const pCtx = probeCanvas.getContext('2d')
        if (pCtx) {
          pCtx.drawImage(video, roi.sx, roi.sy, roi.sw, roi.sh, 0, 0, pw, ph)
          const res = await detectA4QuadWithAI(probeCanvas, {
            trimInset: 0,
            minConfidence: 0.3,
            skipIfBusy: true,
          })

          if (stopped || capturedLockRef.current) return

          if (res) {
            const prev = prevQuadRef.current
            const smoothed = prev ? lerpQuad(prev, res.quad, 0.55) : res.quad
            const delta = prev ? maxCornerDelta(prev, res.quad) : 1
            prevQuadRef.current = smoothed
            setLiveQuad(smoothed)

            if (autoCapture && delta < 0.032 && res.confidence >= 0.35) {
              steadyRef.current = Math.min(STEADY_FRAMES_NEEDED, steadyRef.current + 1)
              setSteadyProgress(steadyRef.current / STEADY_FRAMES_NEEDED)
              if (steadyRef.current >= STEADY_FRAMES_NEEDED) {
                handleCapture()
                return
              }
            } else {
              steadyRef.current = 0
              setSteadyProgress(0)
            }
          } else {
            prevQuadRef.current = null
            steadyRef.current = 0
            setLiveQuad(null)
            setSteadyProgress(0)
          }
        }
      }

      if (!stopped && !capturedLockRef.current) {
        timerId = window.setTimeout(runLoop, 60)
      }
    }

    let timerId = window.setTimeout(runLoop, 80)
    return () => {
      stopped = true
      window.clearTimeout(timerId)
    }
  }, [cameraReady, autoCapture, handleCapture])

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

  const polygonPoints = liveQuad
    ? liveQuad.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')
    : ''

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

        <button
          type="button"
          className={`tool-chip ${autoCapture ? 'active-chip' : ''}`}
          onClick={() => {
            setAutoCapture((v) => !v)
            steadyRef.current = 0
            setSteadyProgress(0)
          }}
        >
          <Sparkles size={15} />
          <span>
            {autoCapture ? 'Tự chụp: Bật' : 'Tự chụp: Tắt'}
            {pageCount > 0 ? ` • ${pageCount}` : ''}
          </span>
        </button>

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

      <div className="camera-viewport">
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

            {liveQuad ? (
              <svg
                className="camera-live-crop-svg"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <defs>
                  <mask id="live-ai-crop-mask">
                    <rect x="0" y="0" width="100" height="100" fill="white" />
                    <polygon points={polygonPoints} fill="black" />
                  </mask>
                </defs>
                <rect
                  x="0"
                  y="0"
                  width="100"
                  height="100"
                  fill="rgba(2, 6, 23, 0.35)"
                  mask="url(#live-ai-crop-mask)"
                />
                <polygon
                  points={polygonPoints}
                  fill="rgba(16, 185, 129, 0.14)"
                  stroke="#10b981"
                  strokeWidth="1.0"
                  vectorEffect="non-scaling-stroke"
                />
                {liveQuad.map((pt, idx) => (
                  <circle
                    key={idx}
                    cx={pt.x * 100}
                    cy={pt.y * 100}
                    r="1.4"
                    fill="#10b981"
                    stroke="#ffffff"
                    strokeWidth="0.45"
                  />
                ))}
              </svg>
            ) : (
              <div className="camera-a4-guide" aria-hidden="true">
                <div className="a4-guide-box">
                  <span className="a4-corner tl" />
                  <span className="a4-corner tr" />
                  <span className="a4-corner bl" />
                  <span className="a4-corner br" />
                </div>
              </div>
            )}

            <div className="camera-status-bar" aria-live="polite">
              <div className={`live-status-pill ${liveQuad ? 'detected' : ''}`}>
                <ScanLine size={15} />
                <span>
                  {liveQuad
                    ? autoCapture && steadyProgress > 0
                      ? 'Giữ chắc tay — Đang tự động chụp...'
                      : 'AI đã bắt gọn 4 góc A4 — Giữ yên hoặc bấm chụp'
                    : 'Đưa trọn 4 góc tờ giấy A4 vào khung'}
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
          aria-label="Chụp và tự động cắt giấy A4"
          style={
            steadyProgress > 0
              ? {
                  borderColor: '#10b981',
                  boxShadow: `0 0 0 ${Math.round(steadyProgress * 6)}px rgba(16, 185, 129, 0.35)`,
                }
              : undefined
          }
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
