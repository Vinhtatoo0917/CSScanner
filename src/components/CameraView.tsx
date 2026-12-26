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

function isValidQuadGeometry(q: Quad): boolean {
  const area =
    0.5 *
    Math.abs(
      q[0].x * q[1].y -
        q[1].x * q[0].y +
        q[1].x * q[2].y -
        q[2].x * q[1].y +
        q[2].x * q[3].y -
        q[3].x * q[2].y +
        q[3].x * q[0].y -
        q[0].x * q[3].y
    )
  if (area < 0.12) return false
  const topW = Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y)
  const botW = Math.hypot(q[2].x - q[3].x, q[2].y - q[3].y)
  const leftH = Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y)
  const rightH = Math.hypot(q[2].x - q[1].x, q[2].y - q[1].y)
  return topW > 0.2 && botW > 0.2 && leftH > 0.2 && rightH > 0.2
}

function cloneQuad(q: Quad): Quad {
  return [
    { x: q[0].x, y: q[0].y },
    { x: q[1].x, y: q[1].y },
    { x: q[2].x, y: q[2].y },
    { x: q[3].x, y: q[3].y },
  ]
}

const STEADY_FRAMES_NEEDED = 2
const MAX_MISSED_FRAMES = 3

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

  // Direct-DOM 60fps animation refs (zero React re-render jank!)
  const targetQuadRef = useRef<Quad | null>(null)
  const displayQuadRef = useRef<Quad | null>(null)
  const lastAiQuadRef = useRef<Quad | null>(null)
  const steadyRef = useRef(0)
  const missedRef = useRef(0)

  const maskPolyRef = useRef<SVGPolygonElement | null>(null)
  const strokePolyRef = useRef<SVGPolygonElement | null>(null)
  const cornerRefs = useRef<(SVGCircleElement | null)[]>([null, null, null, null])

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment')
  const [autoCapture, setAutoCapture] = useState(true)
  const [torchOn, setTorchOn] = useState(false)
  const [torchSupported, setTorchSupported] = useState(false)
  const [cameraReady, setCameraReady] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [shutterFlash, setShutterFlash] = useState(false)
  const [hasLiveQuad, setHasLiveQuad] = useState(false)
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
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9)

    // Reuse already-locked smooth AI quad (with tiny 0.5% inward trim) for instant crop
    const locked = targetQuadRef.current ?? displayQuadRef.current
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
    targetQuadRef.current = null
    displayQuadRef.current = null
    lastAiQuadRef.current = null
    steadyRef.current = 0
    missedRef.current = 0
    setHasLiveQuad(false)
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

  // 60fps direct-DOM SVG animation loop for buttery-smooth green quad tracking
  useEffect(() => {
    if (!cameraReady) return
    let rafId = 0

    const animate = () => {
      const target = targetQuadRef.current
      if (target) {
        let cur = displayQuadRef.current
        if (!cur) {
          cur = cloneQuad(target)
          displayQuadRef.current = cur
        } else {
          const alpha = 0.28
          for (let i = 0; i < 4; i++) {
            cur[i].x += (target[i].x - cur[i].x) * alpha
            cur[i].y += (target[i].y - cur[i].y) * alpha
          }
        }

        const pts = `${(cur[0].x * 100).toFixed(2)},${(cur[0].y * 100).toFixed(2)} ${(cur[1].x * 100).toFixed(2)},${(cur[1].y * 100).toFixed(2)} ${(cur[2].x * 100).toFixed(2)},${(cur[2].y * 100).toFixed(2)} ${(cur[3].x * 100).toFixed(2)},${(cur[3].y * 100).toFixed(2)}`
        maskPolyRef.current?.setAttribute('points', pts)
        strokePolyRef.current?.setAttribute('points', pts)
        for (let i = 0; i < 4; i++) {
          const c = cornerRefs.current[i]
          if (c) {
            c.setAttribute('cx', (cur[i].x * 100).toFixed(2))
            c.setAttribute('cy', (cur[i].y * 100).toFixed(2))
          }
        }
      }
      rafId = window.requestAnimationFrame(animate)
    }

    rafId = window.requestAnimationFrame(animate)
    return () => window.cancelAnimationFrame(rafId)
  }, [cameraReady])

  // Fast AI inference loop with anti-flicker grace window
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
        const maxSide = 224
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
            minConfidence: 0.28,
            skipIfBusy: true,
          })

          if (stopped || capturedLockRef.current) return

          if (res && isValidQuadGeometry(res.quad)) {
            missedRef.current = 0
            const prevAi = lastAiQuadRef.current
            const delta = prevAi ? maxCornerDelta(prevAi, res.quad) : 1
            lastAiQuadRef.current = res.quad
            targetQuadRef.current = res.quad
            setHasLiveQuad(true)

            if (autoCapture && delta < 0.032 && res.confidence >= 0.34) {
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
            // Grace window: don't blink out on a single motion-blurred frame
            missedRef.current++
            steadyRef.current = 0
            setSteadyProgress(0)
            if (missedRef.current >= MAX_MISSED_FRAMES) {
              targetQuadRef.current = null
              displayQuadRef.current = null
              lastAiQuadRef.current = null
              setHasLiveQuad(false)
            }
          }
        }
      }

      if (!stopped && !capturedLockRef.current) {
        timerId = window.setTimeout(runLoop, 30)
      }
    }

    let timerId = window.setTimeout(runLoop, 50)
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

            <svg
              className="camera-live-crop-svg"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              style={{ opacity: hasLiveQuad ? 1 : 0, transition: 'opacity 140ms ease' }}
              aria-hidden="true"
            >
              <defs>
                <mask id="live-ai-crop-mask">
                  <rect x="0" y="0" width="100" height="100" fill="white" />
                  <polygon ref={maskPolyRef} points="10,10 90,10 90,90 10,90" fill="black" />
                </mask>
              </defs>
              <rect
                x="0"
                y="0"
                width="100"
                height="100"
                fill="rgba(2, 6, 23, 0.34)"
                mask="url(#live-ai-crop-mask)"
              />
              <polygon
                ref={strokePolyRef}
                points="10,10 90,10 90,90 10,90"
                fill="rgba(16, 185, 129, 0.14)"
                stroke="#10b981"
                strokeWidth="1.05"
                vectorEffect="non-scaling-stroke"
              />
              {[0, 1, 2, 3].map((idx) => (
                <circle
                  key={idx}
                  ref={(el) => {
                    cornerRefs.current[idx] = el
                  }}
                  cx="50"
                  cy="50"
                  r="1.4"
                  fill="#10b981"
                  stroke="#ffffff"
                  strokeWidth="0.45"
                />
              ))}
            </svg>

            {!hasLiveQuad && (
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
              <div className={`live-status-pill ${hasLiveQuad ? 'detected' : ''}`}>
                <ScanLine size={15} />
                <span>
                  {hasLiveQuad
                    ? autoCapture && steadyProgress > 0
                      ? 'Giữ yên — Đang tự động chụp...'
                      : 'Đã bắt 4 góc A4 — Giữ yên hoặc bấm chụp'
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
