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

type PreviewLayoutMode = 'home' | 'split' | 'tv' | 'controller';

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
    return 'home';
  });

  const [copiedLink, setCopiedLink] = useState(false);
  const [mobileHostMode, setMobileHostMode] = useState(false);
  const [mobileShowJoin, setMobileShowJoin] = useState(
    () => joinedViaQr || urlPin.length === 6 || urlView === 'controller',
  );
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
            <img
              src="/assets/aistudio/pitch_tactics_logo_light.png"
              alt="Pitch Tactics"
              className="h-8 w-auto object-contain shrink-0"
            />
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
        ) : !mobileShowJoin && !joinedViaQr && urlView !== 'controller' ? (
          <div className="w-full h-full flex flex-col justify-between p-4 gap-4 overflow-y-auto bg-[#F8FAFC]">
            <div className="flex items-center justify-between gap-2 shrink-0">
              <img
                src="/assets/aistudio/cn_mark_light.png"
                alt="Pitch Tactics"
                className="h-8 w-8 object-contain shrink-0"
              />
              <FullScreenButton compact showInstallOption />
            </div>

            <div className="w-full max-w-md mx-auto my-auto flex flex-col gap-5 py-2">
              <div className="flex flex-col items-center text-center gap-3">
                <img
                  src="/assets/aistudio/pitch_tactics_logo_light.png"
                  alt="Pitch Tactics — for coaches by coaches"
                  className="h-20 sm:h-24 w-auto object-contain"
                />
                <div className="space-y-1">
                  <h1 className="font-display font-extrabold text-xl tracking-tight text-[#0F172A]">
                    What would you like to do?
                  </h1>
                  <p className="text-xs text-[#475569]">
                    Pick a role to get started right away.
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-3">
                <button
                  type="button"
                  onClick={() => setPlayDesignerOpen(true)}
                  className="w-full p-4 rounded-2xl bg-white border-2 border-[#62A9F1] active:bg-[#F0F7FF] shadow-[0_6px_18px_-10px_rgba(21,88,176,0.28)] flex items-center gap-3.5 text-left cursor-pointer"
                >
                  <div className="w-11 h-11 rounded-xl bg-[#EBF4FE] border border-[#BFDBFE] flex items-center justify-center shrink-0">
                    <Wand2 className="w-5 h-5 text-[#1558B0]" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h2 className="font-display font-bold text-base text-[#0F172A]">Design a Play</h2>
                    <p className="text-[11px] text-[#475569] leading-snug">
                      Speak or tap moves and watch 15v15 flow. No PIN needed.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    enterFullscreen().catch(() => {});
                    setMobileHostMode(true);
                  }}
                  className="w-full p-4 rounded-2xl bg-white border border-[#CBD5E1] active:bg-[#F8FAFC] shadow-[0_4px_12px_-8px_rgba(15,23,42,0.12)] flex items-center gap-3.5 text-left cursor-pointer"
                >
                  <div className="w-11 h-11 rounded-xl bg-[#F1F5F9] border border-[#E2E8F0] flex items-center justify-center shrink-0">
                    <Monitor className="w-5 h-5 text-[#0F172A]" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h2 className="font-display font-bold text-base text-[#0F172A]">Host on TV</h2>
                    <p className="text-[11px] text-[#475569] leading-snug">
                      Launch a live pitch room with PIN &amp; QR code.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setMobileShowJoin(true)}
                  className="w-full p-4 rounded-2xl bg-white border border-[#CBD5E1] active:bg-[#F8FAFC] shadow-[0_4px_12px_-8px_rgba(15,23,42,0.12)] flex items-center gap-3.5 text-left cursor-pointer"
                >
                  <div className="w-11 h-11 rounded-xl bg-[#F1F5F9] border border-[#E2E8F0] flex items-center justify-center shrink-0">
                    <Smartphone className="w-5 h-5 text-[#0F172A]" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h2 className="font-display font-bold text-base text-[#0F172A]">Join as Player</h2>
                    <p className="text-[11px] text-[#475569] leading-snug">
                      Enter your squad PIN, pick your jersey, and play live.
                    </p>
                  </div>
                </button>
              </div>
            </div>

            <div className="h-2 shrink-0" />
          </div>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-2 sm:p-4 overflow-y-auto gap-2">
            {!joinedViaQr && urlView !== 'controller' && (
              <div className="w-full max-w-2xl flex items-center justify-start shrink-0">
                <button
                  type="button"
                  onClick={() => setMobileShowJoin(false)}
                  className="h-8 px-2.5 rounded-lg bg-white border border-[#CBD5E1] text-xs font-semibold text-[#475569] cursor-pointer"
                >
                  ← Back to Start
                </button>
              </div>
            )}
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
        {/* Zone 1: Pitch Tactics Logo Anchor */}
        <div className="flex items-center whitespace-nowrap shrink-0">
          {layoutMode === 'home' ? (
            <img
              src="/assets/aistudio/cn_mark_light.png"
              alt="Pitch Tactics"
              className="h-8 w-8 object-contain"
            />
          ) : (
            <img
              src="/assets/aistudio/pitch_tactics_logo_light.png"
              alt="Pitch Tactics"
              className="h-9 sm:h-10 w-auto object-contain"
            />
          )}
        </div>

        {/* Zone 2: View Mode Segmented Control */}
        <nav
          aria-label="Preview Layout"
          className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#F1F5F9]"
        >
          <button
            type="button"
            onClick={() => setLayoutMode('home')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              layoutMode === 'home'
                ? 'bg-white text-[#0F172A] shadow-[0_1px_3px_rgba(15,23,42,0.1)]'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Start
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
            Host TV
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
            Phone Pad
          </button>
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
            Split Demo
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
        {layoutMode === 'home' && (
          <section className="w-full max-w-4xl mx-auto my-auto py-6 sm:py-10 flex flex-col items-center text-center gap-6 sm:gap-8">
            <div className="flex flex-col items-center gap-4">
              <img
                src="/assets/aistudio/pitch_tactics_logo_light.png"
                alt="Pitch Tactics — for coaches by coaches"
                className="h-24 sm:h-32 md:h-36 w-auto object-contain"
              />
              <div className="space-y-2">
                <h1 className="font-display font-extrabold text-2xl sm:text-3xl tracking-tight text-[#0F172A]">
                  What would you like to do?
                </h1>
                <p className="text-sm sm:text-base text-[#475569] max-w-xl mx-auto">
                  Sketch multi-phase plays with voice or tap, display a live 15v15 board on TV, or let players join from their phones.
                </p>
              </div>
            </div>

            <div className="w-full grid grid-cols-1 md:grid-cols-3 gap-4 text-left">
              <button
                type="button"
                onClick={() => setPlayDesignerOpen(true)}
                className="group p-6 rounded-2xl bg-white border-2 border-[#62A9F1] hover:bg-[#F0F7FF] shadow-[0_6px_20px_-10px_rgba(21,88,176,0.28)] flex flex-col gap-3 cursor-pointer transition-all"
              >
                <div className="w-11 h-11 rounded-xl bg-[#EBF4FE] border border-[#BFDBFE] flex items-center justify-center">
                  <Wand2 className="w-5 h-5 text-[#1558B0]" />
                </div>
                <div>
                  <h2 className="font-display font-bold text-lg text-[#0F172A]">Design a Play</h2>
                  <p className="text-xs text-[#475569] mt-1 leading-relaxed">
                    Start from a scrum or lineout, speak or tap moves, and watch realistic 15v15 motion instantly. No PIN needed.
                  </p>
                </div>
                <span className="mt-auto pt-2 text-xs font-bold text-[#1558B0] group-hover:translate-x-0.5 transition-transform">
                  Open Play Designer →
                </span>
              </button>

              <button
                type="button"
                onClick={() => setLayoutMode('tv')}
                className="group p-6 rounded-2xl bg-white border border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC] shadow-[0_4px_14px_-8px_rgba(15,23,42,0.12)] flex flex-col gap-3 cursor-pointer transition-all"
              >
                <div className="w-11 h-11 rounded-xl bg-[#F1F5F9] border border-[#E2E8F0] flex items-center justify-center">
                  <Monitor className="w-5 h-5 text-[#0F172A]" />
                </div>
                <div>
                  <h2 className="font-display font-bold text-lg text-[#0F172A]">Host on TV</h2>
                  <p className="text-xs text-[#475569] mt-1 leading-relaxed">
                    Show a clean full-screen pitch for team huddles and cast live plays with a join PIN & QR code.
                  </p>
                </div>
                <span className="mt-auto pt-2 text-xs font-bold text-[#334155] group-hover:text-[#1558B0]">
                  Launch TV Board →
                </span>
              </button>

              <button
                type="button"
                onClick={() => setLayoutMode('controller')}
                className="group p-6 rounded-2xl bg-white border border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC] shadow-[0_4px_14px_-8px_rgba(15,23,42,0.12)] flex flex-col gap-3 cursor-pointer transition-all"
              >
                <div className="w-11 h-11 rounded-xl bg-[#F1F5F9] border border-[#E2E8F0] flex items-center justify-center">
                  <Smartphone className="w-5 h-5 text-[#0F172A]" />
                </div>
                <div>
                  <h2 className="font-display font-bold text-lg text-[#0F172A]">Join as Player</h2>
                  <p className="text-xs text-[#475569] mt-1 leading-relaxed">
                    Enter your squad PIN, pick your jersey, and run live plays together with pass, kick & voice comms.
                  </p>
                </div>
                <span className="mt-auto pt-2 text-xs font-bold text-[#334155] group-hover:text-[#1558B0]">
                  Open Controller →
                </span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setLayoutMode('split')}
              className="text-xs font-semibold text-[#64748B] hover:text-[#1558B0] underline underline-offset-4 cursor-pointer"
            >
              Or preview TV + Phone side by side (Split Demo)
            </button>
          </section>
        )}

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
