import React, { useState } from 'react';
import { Download, Maximize, Minimize, Share, X } from 'lucide-react';
import { useFullscreen } from '../hooks/useFullscreen';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface FullScreenButtonProps {
  compact?: boolean;
  showInstallOption?: boolean;
}

export const FullScreenButton: React.FC<FullScreenButtonProps> = ({
  compact = false,
  showInstallOption = false,
}) => {
  const { isFullscreen, canUseFullscreen, toggleFullscreen } = useFullscreen();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const handleFullScreenClick = async () => {
    if (canUseFullscreen) {
      const ok = await toggleFullscreen();
      if (ok) return;
    }
    if (isIOS && !isInstalled) {
      setShowIOSGuide(true);
    } else if (isInstallable) {
      await install();
    }
  };

  const showFullScreenBtn = canUseFullscreen || (isIOS && !isInstalled);

  return (
    <>
      {showFullScreenBtn && (
        <button
          type="button"
          onClick={handleFullScreenClick}
          title={
            isFullscreen
              ? 'Exit Full Screen'
              : canUseFullscreen
                ? 'Hide browser tabs & buttons (Full Screen)'
                : 'Open Full Screen (Add to Home Screen)'
          }
          className={`h-9 px-2.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
            isFullscreen
              ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1]'
              : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC]'
          }`}
        >
          {isFullscreen ? <Minimize className="w-3.5 h-3.5" /> : <Maximize className="w-3.5 h-3.5 text-[#1A6FC4]" />}
          <span className={compact ? 'hidden sm:inline' : ''}>
            {isFullscreen ? 'Exit Full' : 'Full Screen'}
          </span>
        </button>
      )}

      {showInstallOption && isInstallable && !isInstalled && (
        <button
          type="button"
          onClick={() => {
            install().catch(() => {});
          }}
          title="Install Pitch Tactics for edge-to-edge full screen"
          className="h-9 px-2.5 rounded-xl bg-white border border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
        >
          <Download className="w-3.5 h-3.5 text-[#1A6FC4]" />
          <span>Install</span>
        </button>
      )}

      {showIOSGuide && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/45 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white border border-[#E2E8F0] p-5 text-[#0F172A] shadow-[0_20px_50px_-12px_rgba(15,23,42,0.22)]">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="font-display font-bold text-base text-[#0F172A]">
                Full Screen on iPhone / iPad
              </h3>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="p-1.5 rounded-lg bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#475569] hover:text-[#0F172A] cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#475569] leading-relaxed mb-3">
              Safari hides its address bar, tabs, and bottom buttons permanently when Pitch Tactics
              is launched from your Home Screen:
            </p>
            <ol className="text-xs text-[#0F172A] space-y-2 mb-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-3">
              <li className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-[#62A9F1] text-[#0D0D0D] font-bold flex items-center justify-center shrink-0">
                  1
                </span>
                <span>
                  Tap Safari&apos;s <Share className="inline w-3.5 h-3.5 text-[#1A6FC4] mx-0.5" />{' '}
                  <strong>Share</strong> button
                </span>
              </li>
              <li className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-[#62A9F1] text-[#0D0D0D] font-bold flex items-center justify-center shrink-0">
                  2
                </span>
                <span>
                  Tap <strong>Add to Home Screen</strong> and open from the icon
                </span>
              </li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full h-10 rounded-xl bg-[#62A9F1] hover:bg-[#4B97E8] text-[#0D0D0D] font-display font-bold text-xs cursor-pointer"
            >
              Got It
            </button>
          </div>
        </div>
      )}
    </>
  );
};
