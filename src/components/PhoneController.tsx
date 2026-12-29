import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Cast,
  Crosshair,
  LogOut,
  Mic,
  MicOff,
  Monitor,
  Pause,
  RotateCw,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react';
import { useScreenCast } from '../hooks/useScreenCast';
import { playTacticalSound, SquadVoiceManager, unlockAudio } from '../lib/audio';
import type { ClientMessage, RoomStatePayload, TeamSide, UserRole } from '../shared/types';
import { CastScreenModal } from './CastScreenModal';
import { CoachDrawer } from './CoachDrawer';
import { FullScreenButton } from './FullScreenButton';
import { PitchCanvas } from './PitchCanvas';
import { PlaysDrawer } from './PlaysDrawer';
import { TVBroadcastView } from './TVBroadcastView';

interface PhoneControllerProps {
  roomState: RoomStatePayload;
  selfClientId: string;
  role: UserRole;
  connected?: boolean;
  compactFrame?: boolean;
  send: (msg: ClientMessage) => void;
  onLeave: () => void;
  onOpenDesigner?: () => void;
  registerRtcHandler?: (handler: (fromClientId: string, signal: unknown) => void) => void;
  registerVoiceChunkHandler?: (
    handler: (fromClientId: string, sampleRate: number, pcmBase64: string) => void,
  ) => void;
}

export const PhoneController: React.FC<PhoneControllerProps> = ({
  roomState,
  selfClientId,
  role,
  connected = true,
  compactFrame = false,
  send,
  onLeave,
  onOpenDesigner,
  registerRtcHandler,
  registerVoiceChunkHandler,
}) => {
  const [micOn, setMicOn] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [micLevel, setMicLevel] = useState(0);
  const [ballTapMode, setBallTapMode] = useState(false);
  const [showPitchWithController, setShowPitchWithController] = useState(false);
  const [coachDrawerOpen, setCoachDrawerOpen] = useState(false);
  const [playsDrawerOpen, setPlaysDrawerOpen] = useState(false);
  const [isPortraitMobile, setIsPortraitMobile] = useState(false);
  const [isLandscape, setIsLandscape] = useState(true);
  const [micError, setMicError] = useState<string | null>(null);
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const [castModalOpen, setCastModalOpen] = useState(false);
  const [localTvPreview, setLocalTvPreview] = useState(false);
  const cast = useScreenCast(roomState.pin);

  // Virtual Analog Thumbstick State
  const stickZoneRef = useRef<HTMLDivElement | null>(null);
  const stickPointerIdRef = useRef<number | null>(null);
  const [isDraggingStick, setIsDraggingStick] = useState(false);
  const [stickOffset, setStickOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const aimVecRef = useRef<{ vx: number; vy: number }>({ vx: 0, vy: 0 });
  const lastRunDirRef = useRef<{ vx: number; vy: number; at: number }>({ vx: 0, vy: 0, at: 0 });
  const [aimAngleDeg, setAimAngleDeg] = useState<number | null>(null);
  const lastMoveSentRef = useRef<number>(0);
  const lastActionTriggerRef = useRef<number>(0);
  const [controlNotice, setControlNotice] = useState<string | null>(null);
  const controlNoticeTimerRef = useRef<number | null>(null);
  const [confirmLeaveArmed, setConfirmLeaveArmed] = useState(false);
  const leaveTimerRef = useRef<number | null>(null);
  const prevHasBallRef = useRef<boolean>(false);

  const triggerHaptic = useCallback((pattern: number | number[]) => {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch {
      // Ignore if vibration API unavailable or blocked
    }
  }, []);

  // WebRTC Voice Manager
  const voiceRef = useRef<SquadVoiceManager | null>(null);
  const lastSoundIdRef = useRef<number>(0);

  const selfMember = useMemo(
    () => roomState.members.find((m) => m.clientId === selfClientId) ?? null,
    [roomState.members, selfClientId],
  );

  const selfPlayer = useMemo(
    () => roomState.players.find((p) => p.controlledByClientId === selfClientId) ?? null,
    [roomState.players, selfClientId],
  );

  const hasBall = Boolean(selfPlayer && roomState.ball.carrierId === selfPlayer.id);
  const canGrabLooseBall = Boolean(
    selfPlayer &&
      !roomState.ball.carrierId &&
      !roomState.ball.flight &&
      Math.hypot(roomState.ball.x - selfPlayer.x, roomState.ball.y - selfPlayer.y) <= 0.048,
  );
  const canPlayBall = hasBall || canGrabLooseBall;
  const isPaused = roomState.mode === 'PAUSED';
  const isReplay = roomState.mode === 'REPLAY';
  const isMicLocked = role === 'player' && (roomState.muteAll || isPaused);
  const activeRemoteSpeakers = useMemo(
    () => roomState.members.filter((m) => m.clientId !== selfClientId && m.micOn),
    [roomState.members, selfClientId],
  );

  const flashControlNotice = useCallback((message: string) => {
    setControlNotice(message);
    if (controlNoticeTimerRef.current !== null) {
      window.clearTimeout(controlNoticeTimerRef.current);
    }
    controlNoticeTimerRef.current = window.setTimeout(() => {
      setControlNotice(null);
      controlNoticeTimerRef.current = null;
    }, 2000);
  }, []);

  useEffect(() => {
    if (hasBall && !prevHasBallRef.current) {
      triggerHaptic(18);
    }
    prevHasBallRef.current = hasBall;
  }, [hasBall, triggerHaptic]);

  useEffect(() => {
    return () => {
      if (controlNoticeTimerRef.current !== null) {
        window.clearTimeout(controlNoticeTimerRef.current);
      }
      if (leaveTimerRef.current !== null) {
        window.clearTimeout(leaveTimerRef.current);
      }
    };
  }, []);

  const handleLeavePress = () => {
    if (!confirmLeaveArmed) {
      setConfirmLeaveArmed(true);
      flashControlNotice('Tap Leave again to exit room');
      if (leaveTimerRef.current !== null) window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = window.setTimeout(() => {
        setConfirmLeaveArmed(false);
        leaveTimerRef.current = null;
      }, 2600);
      return;
    }
    setConfirmLeaveArmed(false);
    if (leaveTimerRef.current !== null) window.clearTimeout(leaveTimerRef.current);
    onLeave();
  };

  useEffect(() => {
    if (compactFrame) {
      setIsLandscape(true);
      setIsPortraitMobile(false);
      return;
    }
    const checkOrientation = () => {
      const portrait = window.innerHeight > window.innerWidth;
      setIsPortraitMobile(window.innerWidth < 680 && portrait);
      setIsLandscape(!portrait);
    };
    checkOrientation();
    window.addEventListener('resize', checkOrientation);
    return () => window.removeEventListener('resize', checkOrientation);
  }, [compactFrame]);

  useEffect(() => {
    const manager = new SquadVoiceManager({
      sendSignal: (targetClientId, signal) => {
        send({ type: 'rtc:signal', targetClientId, signal });
      },
      onVoiceChunk: (sampleRate, pcmBase64) => {
        send({ type: 'member:voice_chunk', sampleRate, pcmBase64 });
      },
      onMicLevel: (level) => {
        setMicLevel(level);
      },
      onPlaybackBlocked: (blocked) => {
        setPlaybackBlocked(blocked);
      },
    });
    voiceRef.current = manager;
    registerRtcHandler?.((fromId, signal) => {
      manager.handleSignal(fromId, signal).catch(() => {});
    });
    registerVoiceChunkHandler?.((fromId, sampleRate, pcmBase64) => {
      manager.handleVoiceChunk(fromId, sampleRate, pcmBase64);
    });
    return () => {
      manager.destroy();
      voiceRef.current = null;
    };
  }, [send, registerRtcHandler, registerVoiceChunkHandler]);

  useEffect(() => {
    voiceRef.current?.syncPeers(roomState.members, selfClientId, {
      extraListeners: roomState.tvAudioListeners ?? 0,
    });
  }, [roomState.members, roomState.tvAudioListeners, selfClientId]);

  useEffect(() => {
    voiceRef.current?.setSoundEnabled(soundOn);
  }, [soundOn]);

  useEffect(() => {
    if (isMicLocked && micOn) {
      setMicOn(false);
      setMicLevel(0);
      voiceRef.current?.setMicEnabled(false, roomState.members, selfClientId).catch(() => {});
    }
  }, [isMicLocked, micOn, roomState.members, selfClientId]);

  useEffect(() => {
    const evt = roomState.lastSoundEvent;
    if (!evt || evt.id === lastSoundIdRef.current) return;
    lastSoundIdRef.current = evt.id;
    if (soundOn) {
      playTacticalSound(evt.type).catch(() => {});
    }
  }, [roomState.lastSoundEvent, soundOn]);

  const emitMove = useCallback(
    (vx: number, vy: number, force = false) => {
      aimVecRef.current = { vx, vy };
      const mag = Math.hypot(vx, vy);
      if (mag >= 0.12) {
        lastRunDirRef.current = { vx: vx / mag, vy: vy / mag, at: performance.now() };
        setAimAngleDeg((Math.atan2(vy, vx) * 180) / Math.PI);
      } else {
        setAimAngleDeg(null);
      }
      const now = performance.now();
      if (force || now - lastMoveSentRef.current >= 33) {
        lastMoveSentRef.current = now;
        send({ type: 'player:move', vx, vy });
      }
    },
    [send],
  );

  useEffect(() => {
    const keys = new Set<string>();
    const updateFromKeys = () => {
      let vx = 0;
      let vy = 0;
      if (keys.has('ArrowLeft') || keys.has('KeyA')) vx -= 1;
      if (keys.has('ArrowRight') || keys.has('KeyD')) vx += 1;
      if (keys.has('ArrowUp') || keys.has('KeyW')) vy -= 1;
      if (keys.has('ArrowDown') || keys.has('KeyS')) vy += 1;
      if (vx !== 0 || vy !== 0) {
        const mag = Math.hypot(vx, vy);
        emitMove(vx / mag, vy / mag, true);
        setStickOffset({ x: (vx / mag) * 32, y: (vy / mag) * 32 });
      } else if (stickPointerIdRef.current === null) {
        emitMove(0, 0, true);
        setStickOffset({ x: 0, y: 0 });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
        return;
      }
      if (
        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(
          e.code,
        )
      ) {
        if (e.code.startsWith('Arrow')) {
          e.preventDefault();
        }
        if (isPaused || isReplay || !selfPlayer) return;
        keys.add(e.code);
        updateFromKeys();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (keys.delete(e.code)) {
        updateFromKeys();
      }
    };

    const onResetKeys = () => {
      if (keys.size > 0) {
        keys.clear();
        if (stickPointerIdRef.current === null) {
          emitMove(0, 0, true);
          setStickOffset({ x: 0, y: 0 });
        }
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onResetKeys();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onResetKeys);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onResetKeys);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [emitMove, isPaused, isReplay, selfPlayer]);

  const handleStickPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const zone = stickZoneRef.current;
    if (!zone) return;
    const rect = zone.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxRadius = rect.width * 0.36;

    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(dist, maxRadius);
    const angle = Math.atan2(dy, dx);

    const ox = dist > 0 ? Math.cos(angle) * clampedDist : 0;
    const oy = dist > 0 ? Math.sin(angle) * clampedDist : 0;
    setStickOffset({ x: ox, y: oy });

    const normMag = maxRadius > 0 ? clampedDist / maxRadius : 0;
    if (normMag < 0.08) {
      emitMove(0, 0, true);
    } else {
      emitMove(Math.cos(angle) * normMag, Math.sin(angle) * normMag);
    }
  };

  const handleStickDown = (e: React.PointerEvent<HTMLDivElement>) => {
    unlockAudio();
    if (!selfPlayer) {
      flashControlNotice('Select a jersey above to move.');
      return;
    }
    if (isPaused) {
      flashControlNotice('Play paused by Coach.');
      return;
    }
    if (isReplay) {
      flashControlNotice(role === 'coach' ? 'Exit Replay to control players.' : 'Replay in progress.');
      return;
    }
    if (stickPointerIdRef.current !== null) return;
    stickPointerIdRef.current = e.pointerId;
    setIsDraggingStick(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unsupported by browser/WebView
    }
    handleStickPointer(e);
  };

  const handleStickMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stickPointerIdRef.current !== e.pointerId) return;
    handleStickPointer(e);
  };

  const handleStickUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stickPointerIdRef.current !== e.pointerId) return;
    stickPointerIdRef.current = null;
    setIsDraggingStick(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    setStickOffset({ x: 0, y: 0 });
    emitMove(0, 0, true);
  };

  const triggerBallAction = (kind: 'kick' | 'pass_left' | 'pass_right') => {
    const now = performance.now();
    if (now - lastActionTriggerRef.current < 120) return;
    lastActionTriggerRef.current = now;
    unlockAudio();
    if (!selfPlayer) {
      flashControlNotice('Select a jersey above to play.');
      return;
    }
    if (isPaused) {
      flashControlNotice('Play paused by Coach.');
      return;
    }
    if (isReplay) {
      flashControlNotice(role === 'coach' ? 'Exit Replay to control players.' : 'Replay in progress.');
      return;
    }
    if (!canPlayBall) {
      flashControlNotice(
        roomState.ball.carrierId
          ? `Ball held by #${roomState.ball.carrierId.split('-')[1]}`
          : 'Run closer to the ball to pick it up',
      );
      return;
    }
    if (kind === 'kick') {
      const activeMag = Math.hypot(aimVecRef.current.vx, aimVecRef.current.vy);
      const useRecent = activeMag < 0.12 && now - lastRunDirRef.current.at < 750;
      const aimX = useRecent ? lastRunDirRef.current.vx : aimVecRef.current.vx;
      const aimY = useRecent ? lastRunDirRef.current.vy : aimVecRef.current.vy;
      triggerHaptic([24, 15, 18]);
      send({ type: 'player:kick', aimX, aimY });
    } else if (kind === 'pass_left') {
      triggerHaptic(14);
      send({ type: 'player:pass', direction: 'left' });
    } else {
      triggerHaptic(14);
      send({ type: 'player:pass', direction: 'right' });
    }
  };

  const toggleMic = async () => {
    unlockAudio();
    if (isMicLocked) return;
    const next = !micOn;
    setMicError(null);
    if (next) {
      const result = await voiceRef.current?.setMicEnabled(
        true,
        roomState.members,
        selfClientId,
      );
      if (!result?.ok) {
        setMicError(result?.error || 'Microphone permission blocked by browser');
        setMicOn(false);
        setMicLevel(0);
        send({ type: 'member:audio_state', micOn: false, soundOn });
        return;
      }
    } else {
      await voiceRef.current?.setMicEnabled(false, roomState.members, selfClientId);
      setMicLevel(0);
    }
    setMicOn(next);
    send({ type: 'member:audio_state', micOn: next, soundOn });
  };

  const toggleSound = () => {
    unlockAudio();
    const next = !soundOn;
    if (next) {
      setPlaybackBlocked(false);
    }
    setSoundOn(next);
    send({ type: 'member:audio_state', micOn, soundOn: next });
  };

  const jerseyOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string; disabled: boolean }> = [
      { value: 'observer', label: 'Observer', disabled: false },
    ];
    const teams: TeamSide[] = roomState.config.twoTeams ? ['home', 'away'] : ['home'];
    for (const t of teams) {
      for (let j = 1; j <= roomState.config.playersPerTeam; j++) {
        const p = roomState.players.find((pl) => pl.id === `${t}-${j}`);
        const takenByOther = Boolean(
          p?.controlledByClientId && p.controlledByClientId !== selfClientId,
        );
        opts.push({
          value: `${t}-${j}`,
          label: `${t === 'home' ? 'Blue' : 'Red'} #${j}${
            takenByOther ? ` (${p?.controllerName ?? 'Taken'})` : ''
          }`,
          disabled: takenByOther,
        });
      }
    }
    return opts;
  }, [roomState.config, roomState.players, selfClientId]);

  const currentJerseyValue =
    selfMember?.team && selfMember?.jersey ? `${selfMember.team}-${selfMember.jersey}` : 'observer';

  const handleJerseyChange = (val: string) => {
    if (val === 'observer') {
      send({ type: 'member:select_jersey', team: null, jersey: null });
      return;
    }
    const [team, numStr] = val.split('-');
    send({
      type: 'member:select_jersey',
      team: team as TeamSide,
      jersey: Number(numStr),
    });
  };

  // Release stick cleanly if browser tab/app loses focus mid-touch
  useEffect(() => {
    const resetStick = () => {
      if (stickPointerIdRef.current !== null) {
        stickPointerIdRef.current = null;
        setIsDraggingStick(false);
        setStickOffset({ x: 0, y: 0 });
        emitMove(0, 0, true);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') resetStick();
    };
    window.addEventListener('blur', resetStick);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', resetStick);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [emitMove]);

  const splitPitchActive = showPitchWithController;
  const landscapeSplit = splitPitchActive && (isLandscape || compactFrame);
  const portraitSplit = splitPitchActive && !landscapeSplit;

  const stickSizeClass = landscapeSplit
    ? 'w-24 h-24 sm:w-32 sm:h-32'
    : portraitSplit
      ? 'w-28 h-28'
      : compactFrame
        ? 'w-32 h-32'
        : 'w-36 h-36 sm:w-44 sm:h-44';

  const actionBtnSizeClass = landscapeSplit
    ? 'w-12 h-12 sm:w-14 sm:h-14'
    : portraitSplit
      ? 'w-14 h-14'
      : 'w-16 h-16 sm:w-20 sm:h-20';

  return (
    <div className="relative w-full h-full bg-[#F8FAFC] text-[#0F172A] flex flex-col justify-between overflow-hidden select-none">
      {/* Rotate-sideways hint only when in Pad Only portrait mode */}
      {isPortraitMobile && !splitPitchActive && (
        <div className="bg-[#EBF4FE] border-b border-[#BFDBFE] px-3 py-1 flex items-center justify-center gap-2 text-[11px] font-medium text-[#1558B0] shrink-0">
          <RotateCw className="w-3 h-3 text-[#1A6FC4]" />
          <span>Rotate sideways for landscape gamepad · or tap Pitch + Pad</span>
        </div>
      )}

      {/* Top Compact White Header Strip (CN obsidian logo square) */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-2.5 sm:px-3 py-1.5 bg-white border-b border-[#E2E8F0] shrink-0">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
          <img
            src="/assets/aistudio/coach_neps_logo_51f620c7.png"
            alt="Pitch Tactics Pro"
            className="w-6 h-6 rounded-md shrink-0 bg-[#181818]"
          />
          <span className="font-mono-tabular text-xs font-bold tracking-wider text-[#0F172A]">
            {roomState.pin}
          </span>
          <span className="text-[#CBD5E1]" aria-hidden="true">
            ·
          </span>
          <span
            className={`font-mono-tabular text-[11px] font-bold px-1.5 py-0.5 rounded-md ${
              isPaused
                ? 'bg-[#FACC15] text-[#0D0D0D] animate-paused-blink'
                : isReplay
                  ? 'bg-[#62A9F1] text-[#0D0D0D]'
                  : 'bg-[#EBF4FE] text-[#1558B0]'
            }`}
          >
            {roomState.mode}
          </span>
          <span className="hidden sm:inline text-[11px] font-semibold capitalize text-[#475569]">
            {role}
          </span>
          {activeRemoteSpeakers.length > 0 && (
            <span
              title={`Speaking: ${activeRemoteSpeakers.map((m) => m.name).join(', ')}`}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#EBF4FE] border border-[#9EC8F8] text-[10px] font-semibold text-[#1558B0] whitespace-nowrap"
            >
              <Mic className="w-3 h-3" />
              <span className="hidden md:inline max-w-[110px] truncate">
                {activeRemoteSpeakers.length === 1
                  ? activeRemoteSpeakers[0].name
                  : `${activeRemoteSpeakers.length} live`}
              </span>
              <span className="md:hidden font-mono-tabular">{activeRemoteSpeakers.length}</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="Select jersey"
            value={currentJerseyValue}
            onChange={(e) => handleJerseyChange(e.target.value)}
            className="h-9 px-2 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs font-semibold text-[#0F172A] focus:border-[#1A6FC4] focus:outline-none cursor-pointer"
          >
            {jerseyOptions.map((opt) => (
              <option key={opt.value} value={opt.value} disabled={opt.disabled}>
                {opt.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={isMicLocked}
            onClick={toggleMic}
            title={isMicLocked ? 'Muted by Coach' : micOn ? 'Mute mic' : 'Turn mic on'}
            className={`h-9 min-w-[40px] px-2 rounded-xl border flex items-center justify-center gap-1 text-xs font-semibold transition-colors cursor-pointer ${
              isMicLocked
                ? 'bg-[#FEF2F2] text-[#DC2626]/70 border-[#FECACA] cursor-not-allowed'
                : micOn
                  ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#3D8CE0]'
                  : 'bg-white text-[#475569] border-[#CBD5E1] hover:border-[#62A9F1] hover:text-[#0F172A]'
            }`}
          >
            {micOn && !isMicLocked ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
            {micOn && !isMicLocked && (
              <span className="flex items-end gap-[2px] h-3.5" aria-hidden="true">
                <span
                  className="w-[3px] rounded-full bg-[#0D0D0D] transition-all duration-75"
                  style={{ height: `${Math.max(3, Math.round(micLevel * 12))}px` }}
                />
                <span
                  className="w-[3px] rounded-full bg-[#0D0D0D] transition-all duration-75"
                  style={{ height: `${Math.max(4, Math.round(micLevel * 14))}px` }}
                />
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={toggleSound}
            title={soundOn ? 'Mute audio' : 'Enable audio'}
            className={`h-9 min-w-[38px] px-2 rounded-xl border flex items-center justify-center text-xs font-semibold transition-colors cursor-pointer ${
              soundOn
                ? 'bg-white text-[#1A6FC4] border-[#CBD5E1] hover:border-[#62A9F1]'
                : 'bg-[#F1F5F9] text-[#64748B] border-[#E2E8F0]'
            }`}
          >
            {soundOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => {
              unlockAudio();
              setShowPitchWithController((prev) => !prev);
            }}
            title={
              showPitchWithController
                ? 'Switch to Controller Only (for in-person sessions)'
                : 'Show Live Pitch + Controller Split Screen (for remote training)'
            }
            className={`h-9 px-2.5 rounded-xl border text-xs font-semibold flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
              showPitchWithController
                ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#3D8CE0]'
                : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1]'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            <span>{showPitchWithController ? 'Pad Only' : 'Pitch + Pad'}</span>
          </button>

          {!compactFrame && <FullScreenButton compact />}

          <button
            type="button"
            onClick={() => {
              unlockAudio();
              setPlaysDrawerOpen(true);
            }}
            title={role === 'coach' ? 'Open saved tactical plays' : 'Watch team playbook sequences'}
            className={`h-9 px-2.5 rounded-xl border text-xs font-semibold flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
              playsDrawerOpen
                ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#3D8CE0]'
                : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1]'
            }`}
          >
            <BookOpen className={`w-3.5 h-3.5 ${playsDrawerOpen ? 'text-[#0D0D0D]' : 'text-[#1A6FC4]'}`} />
            <span className="hidden sm:inline">Plays</span>
          </button>

          {role === 'coach' && onOpenDesigner && (
            <button
              type="button"
              onClick={() => {
                unlockAudio();
                onOpenDesigner();
              }}
              title="Open Play Designer"
              aria-label="Open Play Designer"
              className="h-9 px-2.5 rounded-xl border border-[#CBD5E1] hover:border-[#62A9F1] bg-white hover:bg-[#EBF4FE] text-[#0F172A] text-xs font-semibold flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer"
            >
              <Wand2 className="w-3.5 h-3.5 text-[#1A6FC4]" />
              <span className="hidden sm:inline">Designer</span>
            </button>
          )}

          {role === 'coach' && (
            <>
              <button
                type="button"
                onClick={() => {
                  unlockAudio();
                  setCastModalOpen(true);
                }}
                title="Cast pitch to TV or second screen"
                className={`h-9 px-2.5 rounded-xl border text-xs font-semibold flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
                  cast.castingState === 'connected'
                    ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#3D8CE0]'
                    : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1]'
                }`}
              >
                <Cast className={`w-3.5 h-3.5 ${cast.castingState === 'connected' ? 'text-[#0D0D0D]' : 'text-[#1A6FC4]'}`} />
                <span className="hidden sm:inline">
                  {cast.castingState === 'connected' ? 'Casting' : 'Cast'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setCoachDrawerOpen(true)}
                className="h-9 px-2.5 rounded-xl bg-[#62A9F1] hover:bg-[#4B97E8] text-[#0D0D0D] text-xs font-bold flex items-center gap-1 whitespace-nowrap cursor-pointer shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Coach Tools</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleLeavePress}
            title={confirmLeaveArmed ? 'Tap again to leave room' : 'Leave room'}
            className={`h-9 px-2.5 rounded-xl border text-xs font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
              confirmLeaveArmed
                ? 'bg-[#FEF2F2] border-[#DC2626] text-[#DC2626]'
                : 'bg-white border-[#CBD5E1] hover:border-[#DC2626] text-[#475569] hover:text-[#DC2626]'
            }`}
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className={confirmLeaveArmed ? 'inline' : 'hidden md:inline'}>
              {confirmLeaveArmed ? 'Confirm?' : 'Leave'}
            </span>
          </button>
        </div>
      </div>

      {!connected && (
        <div className="bg-[#FEFCE8] border-b border-[#FDE68A] px-3 py-1 text-center text-[11px] font-semibold text-[#854D0E] shrink-0">
          Connection paused — reconnecting to live pitch room…
        </div>
      )}

      {!isPaused && !isReplay && selfPlayer && (
        <div
          className={`px-3 py-0.5 text-center text-[11px] font-semibold border-b shrink-0 ${
            hasBall
              ? 'bg-[#FEF9C3] border-[#FACC15] text-[#713F12]'
              : canGrabLooseBall
                ? 'bg-[#EBF4FE] border-[#62A9F1] text-[#1558B0]'
                : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]'
          }`}
        >
          {hasBall
            ? `#${selfPlayer.jersey} has the ball — pass left/right or kick`
            : canGrabLooseBall
              ? `Ball right beside #${selfPlayer.jersey} — tap Pass or Kick`
              : `Jersey #${selfPlayer.jersey} — move into space or call for the ball`}
        </div>
      )}

      {isPaused && (
        <div className="bg-[#FEFCE8] border-b border-[#FACC15] px-3 py-1 flex items-center justify-center gap-2 text-xs font-bold text-[#854D0E] shrink-0">
          <Pause className="w-3.5 h-3.5 animate-paused-blink" />
          <span className="animate-paused-blink">
            PLAY PAUSED BY COACH — MOVEMENT & MICS LOCKED
          </span>
        </div>
      )}

      {isReplay && (
        <div className="bg-[#EBF4FE] border-b border-[#62A9F1] px-3 py-1 flex items-center justify-center gap-2 text-xs font-bold text-[#1558B0] shrink-0">
          <span>
            {selfPlayer
              ? `REPLAY ACTIVE — Watch #${selfPlayer.jersey}'s line on the pitch`
              : 'REPLAY MODE — Controls locked'}
          </span>
          {role === 'coach' && (
            <button
              type="button"
              onClick={() => send({ type: 'coach:replay_exit' })}
              className="h-6 px-2.5 rounded-md bg-[#62A9F1] hover:bg-[#4B97E8] text-[#0D0D0D] text-[11px] font-bold cursor-pointer"
            >
              Exit Replay
            </button>
          )}
        </div>
      )}

      {controlNotice && !isPaused && !isReplay && (
        <div className="bg-[#F1F5F9] border-b border-[#CBD5E1] px-3 py-1 text-center text-[11px] font-semibold text-[#0F172A] shrink-0">
          {controlNotice}
        </div>
      )}

      {micError && (
        <div className="bg-[#FEF2F2] border-b border-[#FECACA] px-3 py-1 text-center text-[11px] font-medium text-[#DC2626] shrink-0">
          {micError}
        </div>
      )}

      {playbackBlocked && soundOn && (
        <button
          type="button"
          onClick={() => {
            unlockAudio();
            setPlaybackBlocked(false);
          }}
          className="w-full bg-[#62A9F1] hover:bg-[#4B97E8] border-b border-[#3D8CE0]/30 px-3 py-1.5 flex items-center justify-center gap-2 text-xs font-bold text-[#0D0D0D] shrink-0 cursor-pointer"
        >
          <Volume2 className="w-3.5 h-3.5 shrink-0" />
          <span>Browser muted incoming voice — Tap here to hear teammates</span>
        </button>
      )}

      {/* Portrait Split Screen Top Pitch */}
      {portraitSplit && (
        <div className="px-3 pt-2 flex items-center justify-center shrink-0">
          <div className="w-full max-w-lg aspect-video rounded-xl overflow-hidden border border-[#E2E8F0] bg-[#0B3D20] shadow-md">
            <PitchCanvas
              roomState={roomState}
              selfClientId={selfClientId}
              compactLabels
              interactionMode={ballTapMode ? 'tap_ball' : 'none'}
              onTapPitch={(x, y) => {
                if (isPaused) {
                  flashControlNotice('Play paused by Coach.');
                  return;
                }
                if (isReplay) {
                  flashControlNotice(role === 'coach' ? 'Exit Replay to move the ball.' : 'Replay in progress.');
                  return;
                }
                if (role !== 'coach' && !hasBall) {
                  flashControlNotice('Pick up the ball first to tap-pass.');
                  return;
                }
                send({ type: 'player:tap_pitch', x, y });
              }}
            />
          </div>
        </div>
      )}

      {/* Main White-Studio Tactile Gamepad Deck */}
      <div
        className={`flex-1 min-h-0 flex items-center justify-between ${
          landscapeSplit ? 'gap-2 sm:gap-3 px-2 sm:px-4 py-1.5' : 'gap-4 px-4 sm:px-8 py-3'
        }`}
      >
        {/* Left Thumb Zone: Virtual Analog Thumbstick */}
        <div className="flex flex-col items-center justify-center gap-1.5 shrink-0">
          <div
            ref={stickZoneRef}
            onPointerDown={handleStickDown}
            onPointerMove={handleStickMove}
            onPointerUp={handleStickUp}
            onPointerCancel={handleStickUp}
            aria-label="Movement thumbstick"
            className={`relative rounded-full bg-[#F1F5F9] border-2 border-[#CBD5E1] shadow-[inset_0_2px_8px_rgba(15,23,42,0.08)] flex items-center justify-center touch-gamepad cursor-pointer ${stickSizeClass} ${
              isPaused || isReplay || !selfPlayer ? 'opacity-50' : ''
            }`}
          >
            <div className="pointer-events-none absolute inset-3 rounded-full border border-[#E2E8F0]" />
            <div className="pointer-events-none absolute w-px h-full bg-[#E2E8F0]" />
            <div className="pointer-events-none absolute h-px w-full bg-[#E2E8F0]" />

            <div
              className={`pointer-events-none rounded-full bg-white border-2 border-[#62A9F1] shadow-[0_6px_16px_rgba(15,23,42,0.16)] flex items-center justify-center ${
                isDraggingStick ? '' : 'transition-transform duration-75'
              } ${
                landscapeSplit ? 'w-11 h-11 sm:w-12 sm:h-12' : 'w-14 h-14 sm:w-16 sm:h-16'
              }`}
              style={{
                transform: `translate3d(${stickOffset.x}px, ${stickOffset.y}px, 0)`,
              }}
            >
              <div className="w-4 h-4 sm:w-5 sm:h-5 rounded-full bg-[#EBF4FE] border border-[#62A9F1]" />
            </div>
          </div>
          <span className="text-[10px] sm:text-[11px] font-semibold text-[#475569] whitespace-nowrap">
            {selfPlayer
              ? `${selfPlayer.team === 'home' ? 'Blue' : 'Red'} #${selfPlayer.jersey}`
              : 'Observer'}
          </span>
        </div>

        {/* Center Zone: Live 16:9 Pitch in Landscape Split Mode OR Ball Status Indicator in Pad-Only */}
        {landscapeSplit ? (
          <div
            className="flex-1 min-w-0 h-full flex items-center justify-center"
            style={{ containerType: 'size' }}
          >
            <div
              className="rounded-xl overflow-hidden border border-[#E2E8F0] bg-[#0B3D20] shadow-md"
              style={{
                width: 'min(100cqw, calc(100cqh * 16 / 9))',
                height: 'min(100cqh, calc(100cqw * 9 / 16))',
              }}
            >
              <PitchCanvas
                roomState={roomState}
                selfClientId={selfClientId}
                compactLabels
                interactionMode={ballTapMode ? 'tap_ball' : 'none'}
                onTapPitch={(x, y) => {
                  if (isPaused) {
                    flashControlNotice('Play paused by Coach.');
                    return;
                  }
                  if (isReplay) {
                    flashControlNotice(role === 'coach' ? 'Exit Replay to move the ball.' : 'Replay in progress.');
                    return;
                  }
                  if (role !== 'coach' && !hasBall) {
                    flashControlNotice('Pick up the ball first to tap-pass.');
                    return;
                  }
                  send({ type: 'player:tap_pitch', x, y });
                }}
              />
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-1.5 sm:gap-2 text-center px-1 sm:px-2">
            <div
              className={`w-12 h-8 sm:w-14 sm:h-9 rounded-full border-2 flex items-center justify-center transition-colors shadow-sm ${
                canPlayBall
                  ? 'bg-[#FACC15] border-[#0F172A] text-[#0D0D0D]'
                  : 'bg-white border-[#CBD5E1] text-[#1A6FC4]'
              }`}
            >
              <span className="font-mono-tabular text-[10px] sm:text-[11px] font-bold">
                {canPlayBall ? 'BALL' : 'OPEN'}
              </span>
            </div>
            <span className="hidden sm:block text-[11px] text-[#64748B] max-w-[148px]">
              {canPlayBall
                ? 'Carrying ball — Pass L/R or Kick'
                : selfPlayer
                  ? roomState.ball.carrierId
                    ? `With #${roomState.ball.carrierId.split('-')[1]}`
                    : 'Run within 3m of ball to pick up'
                  : 'Select a jersey above to play'}
            </span>
          </div>
        )}

        {/* Right Thumb Zone: Crisp White Tactile Action Cluster */}
        <div className="flex items-center justify-center shrink-0">
          <div
            className={`grid grid-cols-3 grid-rows-3 items-center justify-items-center ${
              landscapeSplit ? 'gap-1' : 'gap-2'
            }`}
          >
            {/* Top: KICK (kicks in direction player is running) */}
            <div className="col-start-2 row-start-1">
              <button
                type="button"
                disabled={isPaused || isReplay || !selfPlayer}
                title={canPlayBall ? 'Kick in the direction you are running' : 'Pick up the ball to kick'}
                onPointerDown={(e) => {
                  e.preventDefault();
                  triggerBallAction('kick');
                }}
                onClick={() => triggerBallAction('kick')}
                className={`relative ${actionBtnSizeClass} rounded-full active:scale-95 active:bg-[#62A9F1] active:text-[#0D0D0D] border-2 disabled:opacity-40 flex flex-col items-center justify-center gap-0.5 text-[#0F172A] shadow-[0_4px_12px_rgba(15,23,42,0.1)] touch-gamepad transition-transform cursor-pointer ${
                  canPlayBall ? 'bg-[#EBF4FE] border-[#1A6FC4]' : 'bg-white border-[#62A9F1]/60'
                }`}
              >
                {aimAngleDeg !== null ? (
                  <ArrowRight
                    className={`${landscapeSplit ? 'w-4 h-4' : 'w-5 h-5'} text-[#1A6FC4] transition-transform duration-75`}
                    style={{ transform: `rotate(${aimAngleDeg}deg)` }}
                  />
                ) : (
                  <svg
                    viewBox="0 0 24 24"
                    className={`${landscapeSplit ? 'w-4 h-4' : 'w-5 h-5'} text-[#1A6FC4]`}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M4 17c4-6 10-9 16-10" />
                    <path d="M16 4l4 3-3 4" />
                    <ellipse cx="7" cy="18" rx="3" ry="1.8" />
                  </svg>
                )}
                <span
                  className={`font-display font-bold tracking-wide ${
                    landscapeSplit ? 'text-[9px]' : 'text-[11px]'
                  }`}
                >
                  KICK
                </span>
              </button>
            </div>

            {/* Left: PASS LEFT */}
            <div className="col-start-1 row-start-2">
              <button
                type="button"
                disabled={isPaused || isReplay || !selfPlayer}
                title={canPlayBall ? 'Pass left' : 'Pick up the ball to pass'}
                onPointerDown={(e) => {
                  e.preventDefault();
                  triggerBallAction('pass_left');
                }}
                onClick={() => triggerBallAction('pass_left')}
                className={`${actionBtnSizeClass} rounded-full active:scale-95 active:bg-[#62A9F1] active:text-[#0D0D0D] border-2 disabled:opacity-40 flex flex-col items-center justify-center gap-0.5 text-[#0F172A] shadow-[0_4px_12px_rgba(15,23,42,0.08)] touch-gamepad transition-transform cursor-pointer ${
                  canPlayBall ? 'bg-[#FEFCE8] border-[#0F172A]' : 'bg-white border-[#CBD5E1]'
                }`}
              >
                <ArrowLeft className={landscapeSplit ? 'w-4 h-4' : 'w-5 h-5'} />
                <span
                  className={`font-display font-bold ${
                    landscapeSplit ? 'text-[8px]' : 'text-[10px]'
                  }`}
                >
                  PASS L
                </span>
              </button>
            </div>

            {/* Right: PASS RIGHT */}
            <div className="col-start-3 row-start-2">
              <button
                type="button"
                disabled={isPaused || isReplay || !selfPlayer}
                title={canPlayBall ? 'Pass right' : 'Pick up the ball to pass'}
                onPointerDown={(e) => {
                  e.preventDefault();
                  triggerBallAction('pass_right');
                }}
                onClick={() => triggerBallAction('pass_right')}
                className={`${actionBtnSizeClass} rounded-full active:scale-95 active:bg-[#62A9F1] active:text-[#0D0D0D] border-2 disabled:opacity-40 flex flex-col items-center justify-center gap-0.5 text-[#0F172A] shadow-[0_4px_12px_rgba(15,23,42,0.08)] touch-gamepad transition-transform cursor-pointer ${
                  canPlayBall ? 'bg-[#FEFCE8] border-[#0F172A]' : 'bg-white border-[#CBD5E1]'
                }`}
              >
                <ArrowRight className={landscapeSplit ? 'w-4 h-4' : 'w-5 h-5'} />
                <span
                  className={`font-display font-bold ${
                    landscapeSplit ? 'text-[8px]' : 'text-[10px]'
                  }`}
                >
                  PASS R
                </span>
              </button>
            </div>

            {/* Bottom: BALL / TAP MODE */}
            <div className="col-start-2 row-start-3">
              <button
                type="button"
                onClick={() => {
                  unlockAudio();
                  const next = !ballTapMode;
                  setBallTapMode(next);
                  if (next && !showPitchWithController) {
                    setShowPitchWithController(true);
                  }
                }}
                className={`${actionBtnSizeClass} rounded-full border-2 active:scale-95 flex flex-col items-center justify-center gap-0.5 shadow-[0_4px_12px_rgba(15,23,42,0.08)] touch-gamepad transition-all cursor-pointer ${
                  ballTapMode
                    ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#3D8CE0]'
                    : 'bg-white text-[#475569] border-[#CBD5E1] hover:border-[#62A9F1] hover:text-[#0F172A]'
                }`}
              >
                <Crosshair className={landscapeSplit ? 'w-4 h-4' : 'w-5 h-5'} />
                <span
                  className={`font-display font-bold ${
                    landscapeSplit ? 'text-[8px]' : 'text-[10px]'
                  }`}
                >
                  {ballTapMode ? 'TAP ON' : 'BALL TAP'}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {role === 'coach' && coachDrawerOpen && (
        <CoachDrawer
          roomState={roomState}
          selfClientId={selfClientId}
          send={send}
          castingActive={cast.castingState === 'connected'}
          onOpenCast={() => setCastModalOpen(true)}
          onClose={() => setCoachDrawerOpen(false)}
        />
      )}

      {playsDrawerOpen && (
        <PlaysDrawer
          roomState={roomState}
          selfClientId={selfClientId}
          role={role}
          send={send}
          onClose={() => setPlaysDrawerOpen(false)}
        />
      )}

      {role === 'coach' && castModalOpen && (
        <CastScreenModal
          pin={roomState.pin}
          tvUrl={cast.tvUrl}
          supportsPresentationApi={cast.supportsPresentationApi}
          castingState={cast.castingState}
          castError={cast.castError}
          onStartWirelessCast={cast.startWirelessCast}
          onStopWirelessCast={cast.stopWirelessCast}
          onClearError={cast.clearCastError}
          onPreviewTvHere={() => setLocalTvPreview(true)}
          onClose={() => setCastModalOpen(false)}
        />
      )}

      {role === 'coach' && localTvPreview && (
        <div className="fixed inset-0 z-50 bg-[#FFFFFF] flex items-center justify-center p-2 sm:p-4">
          <div className="w-full max-w-6xl">
            <TVBroadcastView roomState={roomState} selfClientId={selfClientId} suppressAudio />
          </div>
          <button
            type="button"
            onClick={() => setLocalTvPreview(false)}
            className="fixed bottom-4 left-4 h-9 px-3.5 rounded-xl bg-white border border-[#CBD5E1] hover:border-[#62A9F1] text-xs font-semibold text-[#0F172A] flex items-center gap-1.5 shadow-lg cursor-pointer"
          >
            Back to Coach Pad
          </button>
        </div>
      )}
    </div>
  );
};
