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

interface CameraViewProps {
  onCapture: (dataUrl: string) => void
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

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment')
  const [torchOn, setTorchOn] = useState(false)
  const [torchSupported, setTorchSupported] = useState(false)
  const [cameraReady, setCameraReady] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [shutterFlash, setShutterFlash] = useState(false)

  useEffect(() => {
    let cancelled = false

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
    if (!video || !cameraReady || video.videoWidth === 0) return

    setShutterFlash(true)
    setTimeout(() => setShutterFlash(false), 140)

    // Capture full visible frame (capped at 1600px) so post-capture A4 detector sees all 4 corners cleanly
    const roi = getVisibleVideoRoi(video)
    const maxDim = 1600
    const downscale = Math.min(1, maxDim / Math.max(roi.sw, roi.sh))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(100, Math.round(roi.sw * downscale))
    canvas.height = Math.max(100, Math.round(roi.sh * downscale))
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
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92)
    onCapture(dataUrl)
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

        <div className="camera-badge">
          <span className="dot" />
          <span>
            Quét giấy A4{pageCount > 0 ? ` • ${pageCount} trang` : ''}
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

            {/* Clean A4 reference guide — actual crop is auto-detected tightly after capture */}
            <div className="camera-a4-guide" aria-hidden="true">
              <div className="a4-guide-box">
                <span className="a4-corner tl" />
                <span className="a4-corner tr" />
                <span className="a4-corner bl" />
                <span className="a4-corner br" />
              </div>
            </div>

            <div className="camera-status-bar" aria-live="polite">
              <div className="live-status-pill">
                <ScanLine size={15} />
                <span>Đưa trọn 4 góc tờ giấy A4 vào khung rồi bấm chụp</span>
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
