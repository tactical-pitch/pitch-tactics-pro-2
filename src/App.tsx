import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Cast, Check, Copy, Monitor, Smartphone, SplitSquareVertical, Wand2 } from 'lucide-react';
import { CastScreenModal } from './components/CastScreenModal';
import { FullScreenButton } from './components/FullScreenButton';
import { JoinModal } from './components/JoinModal';
import { PhoneController } from './components/PhoneController';
import { PlayDesignerModal } from './components/PlayDesignerModal';
import { TVBroadcastView } from './components/TVBroadcastView';
import { useFullscreen } from './hooks/useFullscreen';
import { useRoomSocket } from './hooks/useRoomSocket';
import { useScreenCast } from './hooks/useScreenCast';
import type { TeamSide, UserRole } from './shared/types';

type PreviewLayoutMode = 'split' | 'tv' | 'controller';

function detectTouchMobileOrTablet(): boolean {
  if (typeof window === 'undefined') return false;
  const isCoarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const shortSide = Math.min(window.innerWidth, window.innerHeight);
  return (isCoarse && shortSide <= 1024) || window.innerWidth < 860 || window.innerHeight < 520;
}

function readUrlParams(): {
  urlPin: string;
  urlView: PreviewLayoutMode | null;
  joinedViaQr: boolean;
} {
  const params = new URLSearchParams(window.location.search);
  const pin = (params.get('pin') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  const view = params.get('view');
  const source = params.get('source');
  const urlView: PreviewLayoutMode | null =
    view === 'controller' || view === 'tv' || view === 'split' ? view : null;
  return {
    urlPin: pin,
    urlView,
    joinedViaQr: source === 'qr',
  };
}

export default function App() {
  const [{ urlPin, urlView, joinedViaQr }] = useState(() => readUrlParams());
  const [isMobileViewport, setIsMobileViewport] = useState(() => detectTouchMobileOrTablet());
  const { enterFullscreen } = useFullscreen();

  const [layoutMode, setLayoutMode] = useState<PreviewLayoutMode>(() => {
    if (urlView) return urlView;
    if (detectTouchMobileOrTablet()) return 'controller';
    return 'split';
  });

  const [copiedLink, setCopiedLink] = useState(false);
  const [mobileHostMode, setMobileHostMode] = useState(false);
  const [desktopCastModalOpen, setDesktopCastModalOpen] = useState(false);
  const [playDesignerOpen, setPlayDesignerOpen] = useState(false);

  const rtcHandlerRef = useRef<((fromClientId: string, signal: unknown) => void) | null>(null);
  const registerRtcHandler = useCallback(
    (handler: (fromClientId: string, signal: unknown) => void) => {
      rtcHandlerRef.current = handler;
    },
    [],
  );

  const voiceChunkHandlerRef = useRef<
    ((fromClientId: string, sampleRate: number, pcmBase64: string) => void) | null
  >(null);
  const registerVoiceChunkHandler = useCallback(
    (handler: (fromClientId: string, sampleRate: number, pcmBase64: string) => void) => {
      voiceChunkHandlerRef.current = handler;
    },
    [],
  );

  const hostRtcHandlerRef = useRef<((fromClientId: string, signal: unknown) => void) | null>(null);
  const registerHostRtcHandler = useCallback(
    (handler: (fromClientId: string, signal: unknown) => void) => {
      hostRtcHandlerRef.current = handler;
    },
    [],
  );

  const hostVoiceChunkHandlerRef = useRef<
    ((fromClientId: string, sampleRate: number, pcmBase64: string) => void) | null
  >(null);
  const registerHostVoiceChunkHandler = useCallback(
    (handler: (fromClientId: string, sampleRate: number, pcmBase64: string) => void) => {
      hostVoiceChunkHandlerRef.current = handler;
    },
    [],
  );

  // 1. TV Broadcast Host WebSocket
  const hostSocket = useRoomSocket({
    onRtcSignal: (fromId, signal) => hostRtcHandlerRef.current?.(fromId, signal),
    onVoiceChunk: (fromId, sampleRate, pcmBase64) =>
      hostVoiceChunkHandlerRef.current?.(fromId, sampleRate, pcmBase64),
  });
  const hostEnabled = layoutMode === 'split' || layoutMode === 'tv' || mobileHostMode;

  useEffect(() => {
    if (!hostEnabled) return;
    if (hostSocket.connected && !hostSocket.attachment) {
      hostSocket.send({
        type: 'host:create_or_attach',
        pin: urlPin.length === 6 ? urlPin : undefined,
      });
    }
  }, [hostEnabled, hostSocket.connected, hostSocket.attachment, hostSocket.send, urlPin]);

  // 2. Phone Controller WebSocket
  const controllerSocket = useRoomSocket({
    onRtcSignal: (fromId, signal) => rtcHandlerRef.current?.(fromId, signal),
    onVoiceChunk: (fromId, sampleRate, pcmBase64) =>
      voiceChunkHandlerRef.current?.(fromId, sampleRate, pcmBase64),
  });

  useEffect(() => {
    const targetPin = controllerSocket.roomState?.pin;
    if (
      layoutMode === 'split' &&
      targetPin &&
      hostSocket.connected &&
      hostSocket.attachment?.pin &&
      hostSocket.attachment.pin !== targetPin
    ) {
      hostSocket.send({ type: 'host:create_or_attach', pin: targetPin });
    }
  }, [
    layoutMode,
    controllerSocket.roomState?.pin,
    hostSocket.connected,
    hostSocket.attachment?.pin,
    hostSocket.send,
  ]);

  useEffect(() => {
    const onResize = () => {
      const mobile = detectTouchMobileOrTablet();
      setIsMobileViewport(mobile);
      if (mobile && !urlView) {
        setLayoutMode('controller');
      }
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, [urlView]);

  const activePin = useMemo(() => {
    if (controllerSocket.roomState?.pin) return controllerSocket.roomState.pin;
    if (urlPin.length === 6) return urlPin;
    return hostSocket.attachment?.pin ?? hostSocket.roomState?.pin ?? '';
  }, [
    controllerSocket.roomState?.pin,
    urlPin,
    hostSocket.attachment?.pin,
    hostSocket.roomState?.pin,
  ]);

  const desktopCast = useScreenCast(activePin);

  const handleJoinController = useCallback(
    (params: {
      pin: string;
      createRoom?: boolean;
      name: string;
      role: UserRole;
      passcode?: string;
      team: TeamSide | null;
      jersey: number | null;
    }) => {
      controllerSocket.send({
        type: 'member:join',
        pin: params.pin,
        createRoom: params.createRoom,
        name: params.name,
        role: params.role,
        passcode: params.passcode,
        team: params.team,
        jersey: params.jersey,
      });
    },
    [controllerSocket.send],
  );

  const handleCopyInviteLink = () => {
    if (!activePin) return;
    const shareUrl = `${window.location.origin}/?pin=${encodeURIComponent(activePin)}&view=controller`;
    navigator.clipboard?.writeText(shareUrl).then(() => {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    });
  };

  // Dedicated TV Cast / Second-Screen Broadcast Receiver (?pin=XXXXXX&view=tv)
  if (urlView === 'tv') {
    return (
      <main className="fixed inset-0 w-screen h-[100dvh] bg-[#FFFFFF] safe-area-shell flex items-center justify-center p-2 sm:p-4 overflow-hidden">
        <div className="w-full max-w-[1440px] max-h-full flex items-center justify-center">
          <TVBroadcastView
            roomState={hostSocket.roomState}
            hostClientId={hostSocket.attachment?.clientId}
            sendHost={hostSocket.send}
            registerHostRtcHandler={registerHostRtcHandler}
            registerHostVoiceChunkHandler={registerHostVoiceChunkHandler}
          />
        </div>
        <div className="fixed bottom-3 left-3 z-20 opacity-75 hover:opacity-100 transition-opacity">
          <FullScreenButton compact />
        </div>
      </main>
    );
  }

  // Pure Mobile / Tablet / QR-Scan Full-Screen Controller Mode
  if (isMobileViewport || urlView === 'controller') {
    if (mobileHostMode && !joinedViaQr && urlView !== 'controller') {
      return (
        <main className="fixed inset-0 w-screen h-[100dvh] bg-[#F8FAFC] safe-area-shell flex flex-col items-center justify-between p-2 sm:p-3 gap-2 overflow-hidden">
          <div className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-2xl bg-white border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.04)] shrink-0">
            <div className="bg-[#181818] px-2.5 py-1 rounded-lg flex items-center shrink-0">
              <img
                src="/assets/aistudio/CN_Coach_Neps_Logo__1__733d1d79.png"
                alt="Pitch Tactics"
                className="h-6 w-auto object-contain"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <FullScreenButton compact />
              <button
                type="button"
                onClick={() => setMobileHostMode(false)}
                className="h-9 px-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#EBF4FE] text-xs font-semibold text-[#0F172A] flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <Smartphone className="w-3.5 h-3.5 text-[#1A6FC4]" />
                Back to Join Pad
              </button>
            </div>
          </div>
          <div className="w-full flex-1 min-h-0 flex items-center justify-center">
            <TVBroadcastView
              roomState={hostSocket.roomState}
              hostClientId={hostSocket.attachment?.clientId}
              sendHost={hostSocket.send}
              registerHostRtcHandler={registerHostRtcHandler}
              registerHostVoiceChunkHandler={registerHostVoiceChunkHandler}
            />
          </div>
        </main>
      );
    }

    const isJoined =
      controllerSocket.attachment &&
      !controllerSocket.attachment.isHost &&
      controllerSocket.roomState;

    return (
      <main className="fixed inset-0 w-screen h-[100dvh] bg-[#F8FAFC] overflow-hidden safe-area-shell">
        {isJoined && controllerSocket.roomState && controllerSocket.attachment ? (
          <PhoneController
            roomState={controllerSocket.roomState}
            selfClientId={controllerSocket.attachment.clientId}
            role={controllerSocket.attachment.role === 'coach' ? 'coach' : 'player'}
            connected={controllerSocket.connected}
            send={controllerSocket.send}
            onLeave={() => controllerSocket.resetSession()}
            onOpenDesigner={() => setPlayDesignerOpen(true)}
            registerRtcHandler={registerRtcHandler}
            registerVoiceChunkHandler={registerVoiceChunkHandler}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
            <JoinModal
              initialPin={activePin}
              errorMessage={controllerSocket.errorMessage}
              onClearError={controllerSocket.clearError}
              onJoin={handleJoinController}
              onEnterFullscreen={() => {
                enterFullscreen().catch(() => {});
              }}
              onHostTv={
                !joinedViaQr && urlView !== 'controller'
                  ? () => setMobileHostMode(true)
                  : undefined
              }
              onOpenDesigner={() => setPlayDesignerOpen(true)}
            />
          </div>
        )}
        {playDesignerOpen && (
          <PlayDesignerModal onClose={() => setPlayDesignerOpen(false)} />
        )}
      </main>
    );
  }

  const controllerJoined =
    controllerSocket.attachment &&
    !controllerSocket.attachment.isHost &&
    controllerSocket.roomState;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      {/* Clean 3-Zone White Studio Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-4 px-3 sm:px-6 py-2.5 bg-white border-b border-[#E2E8F0] shrink-0">
        {/* Zone 1: CN Business Logo Anchor */}
        <div className="flex items-center whitespace-nowrap shrink-0">
          <div className="bg-[#181818] px-3 py-1.5 rounded-xl flex items-center shadow-[0_1px_2px_rgba(15,23,42,0.12)]">
            <img
              src="/assets/aistudio/CN_Coach_Neps_Logo__1__733d1d79.png"
              alt="Pitch Tactics"
              className="h-7 w-auto object-contain"
            />
          </div>
        </div>

        {/* Zone 2: View Mode Segmented Control */}
        <nav
          aria-label="Preview Layout"
          className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#F1F5F9]"
        >
          <button
            type="button"
            onClick={() => setLayoutMode('split')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              layoutMode === 'split'
                ? 'bg-white text-[#0F172A] shadow-[0_1px_3px_rgba(15,23,42,0.1)]'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <SplitSquareVertical className={`w-3.5 h-3.5 ${layoutMode === 'split' ? 'text-[#1A6FC4]' : ''}`} />
            Split Preview
          </button>
          <button
            type="button"
            onClick={() => setLayoutMode('tv')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              layoutMode === 'tv'
                ? 'bg-white text-[#0F172A] shadow-[0_1px_3px_rgba(15,23,42,0.1)]'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <Monitor className={`w-3.5 h-3.5 ${layoutMode === 'tv' ? 'text-[#1A6FC4]' : ''}`} />
            TV Only
          </button>
          <button
            type="button"
            onClick={() => setLayoutMode('controller')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              layoutMode === 'controller'
                ? 'bg-white text-[#0F172A] shadow-[0_1px_3px_rgba(15,23,42,0.1)]'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <Smartphone className={`w-3.5 h-3.5 ${layoutMode === 'controller' ? 'text-[#1A6FC4]' : ''}`} />
            Phone Controller Only
          </button>
        </nav>

        {/* Zone 3: Primary Actions (Play Designer, Cast to Screen & Copy Team Join Link) */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPlayDesignerOpen(true)}
            title="Design multi-phase rugby plays with 15 attacking players"
            className="h-9 px-3 rounded-xl bg-white hover:bg-[#EBF4FE] border border-[#CBD5E1] hover:border-[#62A9F1] text-xs font-semibold text-[#0F172A] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Wand2 className="w-3.5 h-3.5 text-[#1A6FC4]" />
            <span>Play Designer</span>
          </button>
          <FullScreenButton compact />
          {activePin && (
            <button
              type="button"
              onClick={() => setDesktopCastModalOpen(true)}
              title="Cast pitch to TV, Chromecast, or second monitor"
              className={`h-9 px-3 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                desktopCast.castingState === 'connected'
                  ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1]'
                  : 'bg-white hover:bg-[#F8FAFC] border-[#CBD5E1] hover:border-[#62A9F1] text-[#0F172A]'
              }`}
            >
              <Cast className={`w-3.5 h-3.5 ${desktopCast.castingState === 'connected' ? 'text-[#0D0D0D]' : 'text-[#1A6FC4]'}`} />
              <span>{desktopCast.castingState === 'connected' ? 'Casting TV' : 'Cast TV'}</span>
            </button>
          )}
          {activePin && (
            <button
              type="button"
              onClick={handleCopyInviteLink}
              className="h-9 px-3.5 rounded-xl bg-[#62A9F1] hover:bg-[#4B97E8] text-xs font-bold text-[#0D0D0D] flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
            >
              {copiedLink ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Copied ({activePin})</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>
                    Copy Link · <span className="font-mono-tabular font-bold">{activePin}</span>
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </header>

      {/* Main Content Stage */}
      <main className="flex-1 flex flex-col items-center justify-start p-4 lg:p-6 gap-5 max-w-[1280px] w-full mx-auto">
        {/* TOP: 16:9 Horizontal TV Broadcast Pitch (Zero Coach Tools!) */}
        {(layoutMode === 'split' || layoutMode === 'tv') && (
          <section
            aria-label="TV Broadcast Pitch"
            className={
              layoutMode === 'tv' ? 'w-full max-w-6xl mx-auto my-auto' : 'w-full max-w-5xl mx-auto'
            }
          >
            <TVBroadcastView
              roomState={hostSocket.roomState}
              selfClientId={controllerJoined ? controllerSocket.attachment?.clientId : null}
              hostClientId={hostSocket.attachment?.clientId}
              suppressAudio={Boolean(controllerJoined && layoutMode === 'split')}
              sendHost={hostSocket.send}
              registerHostRtcHandler={registerHostRtcHandler}
              registerHostVoiceChunkHandler={registerHostVoiceChunkHandler}
            />
          </section>
        )}

        {/* BOTTOM: Realistic Landscape Phone Frame Remote Controller */}
        {(layoutMode === 'split' || layoutMode === 'controller') && (
          <section
            aria-label="Landscape Phone Remote Controller"
            className={`w-full flex flex-col items-center ${
              layoutMode === 'controller' ? 'my-auto py-4' : ''
            }`}
          >
            {/* Realistic Landscape Phone Bezel (CN Obsidian hardware frame around bright white UI) */}
            <div className="w-full max-w-[780px] rounded-[30px] p-3 bg-[#181818] border border-[#0F172A] shadow-[0_18px_40px_-16px_rgba(15,23,42,0.28)] flex items-center gap-2.5">
              {/* Left Phone Speaker/Camera Notch */}
              <div className="hidden sm:flex flex-col items-center justify-center gap-2 w-4 shrink-0">
                <div className="w-2 h-2 rounded-full bg-[#334155]" />
                <div className="w-1.5 h-10 rounded-full bg-[#334155]" />
              </div>

              {/* Phone Screen Viewport (Landscape aspect) */}
              <div className="flex-1 h-[348px] sm:h-[372px] rounded-[18px] overflow-hidden border border-[#334155]/40 bg-white">
                {controllerJoined && controllerSocket.roomState && controllerSocket.attachment ? (
                  <PhoneController
                    roomState={controllerSocket.roomState}
                    selfClientId={controllerSocket.attachment.clientId}
                    role={controllerSocket.attachment.role === 'coach' ? 'coach' : 'player'}
                    connected={controllerSocket.connected}
                    compactFrame
                    send={controllerSocket.send}
                    onLeave={() => controllerSocket.resetSession()}
                    onOpenDesigner={() => setPlayDesignerOpen(true)}
                    registerRtcHandler={registerRtcHandler}
                    registerVoiceChunkHandler={registerVoiceChunkHandler}
                  />
                ) : (
                  <JoinModal
                    initialPin={activePin}
                    compact
                    errorMessage={controllerSocket.errorMessage}
                    onClearError={controllerSocket.clearError}
                    onJoin={handleJoinController}
                    onOpenDesigner={() => setPlayDesignerOpen(true)}
                  />
                )}
              </div>

              {/* Right Phone Home Bar */}
              <div className="hidden sm:flex items-center justify-center w-2 shrink-0">
                <div className="w-1 h-14 rounded-full bg-[#475569]" />
              </div>
            </div>
          </section>
        )}
      </main>

      {playDesignerOpen && (
        <PlayDesignerModal onClose={() => setPlayDesignerOpen(false)} />
      )}

      {desktopCastModalOpen && activePin && (
        <CastScreenModal
          pin={activePin}
          tvUrl={desktopCast.tvUrl}
          supportsPresentationApi={desktopCast.supportsPresentationApi}
          castingState={desktopCast.castingState}
          castError={desktopCast.castError}
          onStartWirelessCast={desktopCast.startWirelessCast}
          onStopWirelessCast={desktopCast.stopWirelessCast}
          onClearError={desktopCast.clearCastError}
          onPreviewTvHere={() => setLayoutMode('tv')}
          onClose={() => setDesktopCastModalOpen(false)}
        />
      )}
    </div>
  );
}
