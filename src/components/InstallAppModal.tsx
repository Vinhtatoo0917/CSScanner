import { ExternalLink, PlusSquare, Share, Smartphone, X } from 'lucide-react'

interface InstallAppModalProps {
  onClose: () => void
}

function detectEnv() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  const isIOS = /iPad|iPhone|iPod/i.test(ua)
  const isInApp = /FBAN|FBAV|Messenger|Zalo|Line|Instagram/i.test(ua)
  return { isIOS, isInApp }
}

export function InstallAppModal({ onClose }: InstallAppModalProps) {
  const { isIOS, isInApp } = detectEnv()

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Đưa CSScanner ra màn hình chính"
    >
      <div className="bottom-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-header">
          <div className="sheet-title">
            <Smartphone size={20} className="sheet-icon" />
            <h3>Đưa ra màn hình chính</h3>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Đóng hướng dẫn"
          >
            <X size={20} />
          </button>
        </div>

        <p className="sheet-desc">
          Cài <strong>CSScanner</strong> ra màn hình chính để mở toàn màn hình như ứng dụng
          thật, camera mượt hơn và dùng được ngay cả khi mạng yếu.
        </p>

        {isInApp ? (
          <ol className="install-steps">
            <li>
              <span className="step-dot">1</span>
              <div>
                <strong>Mở bằng trình duyệt gốc:</strong> Bấm dấu <strong>•••</strong> ở góc
                trên phải rồi chọn{' '}
                <strong>
                  <ExternalLink size={13} style={{ verticalAlign: '-2px' }} /> Mở bằng{' '}
                  {isIOS ? 'Safari' : 'Chrome'}
                </strong>
                .
              </div>
            </li>
            <li>
              <span className="step-dot">2</span>
              <div>
                <strong>Thêm vào màn hình chính:</strong> Trong {isIOS ? 'Safari' : 'Chrome'},
                bấm nút{' '}
                {isIOS ? (
                  <>
                    <strong>
                      <Share size={13} style={{ verticalAlign: '-2px' }} /> Chia sẻ
                    </strong>{' '}
                    ở thanh dưới → chọn{' '}
                    <strong>
                      <PlusSquare size={13} style={{ verticalAlign: '-2px' }} /> Thêm vào Màn
                      hình chính
                    </strong>
                  </>
                ) : (
                  <>
                    <strong>⋮ (Menu)</strong> → chọn{' '}
                    <strong>Thêm vào màn hình chính / Cài đặt ứng dụng</strong>
                  </>
                )}
                .
              </div>
            </li>
          </ol>
        ) : isIOS ? (
          <ol className="install-steps">
            <li>
              <span className="step-dot">1</span>
              <div>
                Bấm nút{' '}
                <strong>
                  <Share size={14} style={{ verticalAlign: '-2px' }} /> Chia sẻ
                </strong>{' '}
                ở giữa thanh dưới cùng của Safari.
              </div>
            </li>
            <li>
              <span className="step-dot">2</span>
              <div>
                Cuộn xuống và chọn{' '}
                <strong>
                  <PlusSquare size={14} style={{ verticalAlign: '-2px' }} /> Thêm vào Màn hình
                  chính (Add to Home Screen)
                </strong>
                .
              </div>
            </li>
            <li>
              <span className="step-dot">3</span>
              <div>
                Bấm <strong>Thêm (Add)</strong> ở góc trên phải để hoàn tất.
              </div>
            </li>
          </ol>
        ) : (
          <ol className="install-steps">
            <li>
              <span className="step-dot">1</span>
              <div>
                Bấm nút <strong>⋮ (Menu)</strong> ở góc trên phải trình duyệt Chrome / Edge.
              </div>
            </li>
            <li>
              <span className="step-dot">2</span>
              <div>
                Chọn <strong>Thêm vào màn hình chính</strong> hoặc{' '}
                <strong>Cài đặt ứng dụng (Install app)</strong>.
              </div>
            </li>
          </ol>
        )}

        <button type="button" className="btn primary lg sheet-ok-btn" onClick={onClose}>
          Đã hiểu
        </button>
      </div>
    </div>
  )
}
