import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Copy,
  Download,
  Hand,
  Link2,
  Pause,
  Play,
  Plus,
  Radio,
  Save,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { renderRugbyPitchFrame } from '../lib/pitchRenderer';
import { exportPlayToVideo } from '../lib/videoExporter';
import {
  DEFAULT_TRANSFER_PEAK_Z,
  evaluatePlayAtTime,
  FORMATION_LABELS,
  getTotalPlayDuration,
  TRANSFER_LABELS,
  ZONE_LABELS,
} from '../shared/plays';
import type {
  BallTransferKind,
  DrawingColor,
  PlayStep,
  TacticalPlay,
} from '../shared/types';

interface PlaySequenceModalProps {
  play: TacticalPlay;
  mode: 'review' | 'edit';
  highlightPlayerId?: string | null;
  onSavePlay?: (updated: TacticalPlay) => void;
  onLoadToPitch?: (play: TacticalPlay, autoPlay: boolean) => void;
  onClose: () => void;
}

const TRANSFER_OPTIONS: BallTransferKind[] = ['pass', 'throw', 'kick', 'carry', 'ruck_recycle'];
const DRAW_COLORS: DrawingColor[] = ['#FACC15', '#62A9F1', '#EF4444', '#FFFFFF'];

function formatPlayerTag(id: string | null): string {
  if (!id) return 'Ruck';
  const [team, jersey] = id.split('-');
  return `${team === 'home' ? 'Blue' : 'Red'} #${jersey}`;
}

export const PlaySequenceModal: React.FC<PlaySequenceModalProps> = ({
  play,
  mode,
  highlightPlayerId = null,
  onSavePlay,
  onLoadToPitch,
  onClose,
}) => {
  const isCoachEdit = mode === 'edit';

  const [draftName, setDraftName] = useState(play.name);
  const [draftNotes, setDraftNotes] = useState(play.notes);
  const [steps, setSteps] = useState<PlayStep[]>(() =>
    play.steps.map((s) => ({
      ...s,
      players: s.players.map((p) => ({ ...p })),
      ball: { ...s.ball },
      ballTransfer: s.ballTransfer ? { ...s.ballTransfer } : null,
      drawings: s.drawings.map((d) =>
        d.kind === 'stroke' ? { ...d, points: d.points.map((pt) => ({ ...pt })) } : { ...d },
      ),
    })),
  );
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const [tool, setTool] = useState<'drag' | 'link' | 'arrow'>('drag');
  const [transferKind, setTransferKind] = useState<BallTransferKind>('pass');
  const [drawColor, setDrawColor] = useState<DrawingColor>('#FACC15');
  const [pendingFromId, setPendingFromId] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [playTime, setPlayTime] = useState(0);

  // Video export state
  const [exporting, setExporting] = useState(false);
  const [exportPct, setExportPct] = useState(0);
  const [exportLabel, setExportLabel] = useState('');
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportDone, setExportDone] = useState<string | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ kind: 'player' | 'ball'; id?: string } | null>(null);
  const arrowDraftRef = useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null);

  const totalDuration = useMemo(() => getTotalPlayDuration(steps), [steps]);

  const currentPlay: TacticalPlay = useMemo(
    () => ({
      ...play,
      name: draftName.trim() || play.name,
      notes: draftNotes.trim(),
      updatedAt: new Date().toISOString(),
      steps,
    }),
    [play, draftName, draftNotes, steps],
  );

  // Playback animation loop
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastMs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastMs) / 1000);
      lastMs = now;
      setPlayTime((prev) => {
        const next = prev + dt * speed;
        if (next >= totalDuration) {
          setIsPlaying(false);
          return totalDuration;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, speed, totalDuration]);

  // Evaluate rendered frame: either animated playback OR static active step for editing
  const evaluatedFrame = useMemo(() => {
    if (isPlaying || (!isCoachEdit && playTime > 0)) {
      return evaluatePlayAtTime(steps, playTime);
    }
    const clampedIdx = Math.max(0, Math.min(steps.length - 1, activeStepIdx));
    const s = steps[clampedIdx];
    return {
      stepIndex: clampedIdx,
      prevStepIndex: Math.max(0, clampedIdx - 1),
      localProgress: 1,
      players: s.players,
      ball: { x: s.ball.x, y: s.ball.y, z: 0, carrierId: s.ball.carrierId },
      activeTransfer: s.ballTransfer,
      label: s.label,
      drawings: s.drawings,
      totalDurationSec: totalDuration,
    };
  }, [isPlaying, isCoachEdit, playTime, steps, activeStepIdx, totalDuration]);

  // Draw canvas whenever frame/preview changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let transferPreview: {
      fromX: number;
      fromY: number;
      toX: number;
      toY: number;
      kind: BallTransferKind;
    } | null = null;

    if (isCoachEdit && !isPlaying && activeStepIdx > 0) {
      const prevStep = steps[activeStepIdx - 1];
      const currStep = steps[activeStepIdx];
      const bt = currStep.ballTransfer;
      if (bt && bt.kind !== 'none') {
        const fromP = bt.fromPlayerId
          ? prevStep.players.find((p) => p.id === bt.fromPlayerId)
          : null;
        const toP = bt.toPlayerId ? currStep.players.find((p) => p.id === bt.toPlayerId) : null;
        transferPreview = {
          fromX: fromP?.x ?? prevStep.ball.x,
          fromY: fromP?.y ?? prevStep.ball.y,
          toX: toP?.x ?? currStep.ball.x,
          toY: toP?.y ?? currStep.ball.y,
          kind: bt.kind,
        };
      }
    }

    const drawingsToDraw =
      arrowDraftRef.current
        ? [
            ...evaluatedFrame.drawings,
            {
              id: 'draft-arr',
              kind: 'arrow' as const,
              ...arrowDraftRef.current,
              color: drawColor,
            },
          ]
        : evaluatedFrame.drawings;

    renderRugbyPitchFrame(ctx, {
      width: targetW,
      height: targetH,
      players: evaluatedFrame.players,
      ball: evaluatedFrame.ball,
      drawings: drawingsToDraw,
      highlightPlayerId,
      pendingLinkFromId: pendingFromId,
      transferPreview,
    });
  }, [evaluatedFrame, highlightPlayerId, pendingFromId, isCoachEdit, isPlaying, activeStepIdx, steps, drawColor]);

  // Escape closes modal cleanly
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    return () => {
      exportAbortRef.current?.abort();
    };
  }, []);

  const jumpToStep = (idx: number) => {
    setIsPlaying(false);
    setActiveStepIdx(idx);
    setPendingFromId(null);
    if (steps.length <= 1 || idx === 0) {
      setPlayTime(0);
      return;
    }
    let t = 0;
    for (let i = 1; i <= idx; i++) {
      t += Math.max(0.4, steps[i].durationSec);
    }
    setPlayTime(t);
  };

  const getNormalizedCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0.04, Math.min(0.96, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0.04, Math.min(0.96, (e.clientY - rect.top) / rect.height)),
    };
  };

  const updateActiveStep = (updater: (step: PlayStep) => PlayStep) => {
    setSteps((prev) => prev.map((s, idx) => (idx === activeStepIdx ? updater(s) : s)));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isCoachEdit || isPlaying) return;
    const { x, y } = getNormalizedCoords(e);
    const curr = steps[activeStepIdx];

    if (tool === 'arrow') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported
      }
      arrowDraftRef.current = { x1: x, y1: y, x2: x, y2: y };
      return;
    }

    // Find closest player
    let hitPlayer = null as PlayStep['players'][number] | null;
    let minDist = 0.045;
    for (const p of curr.players) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < minDist) {
        minDist = d;
        hitPlayer = p;
      }
    }

    if (tool === 'link') {
      if (!hitPlayer) {
        // Clicking empty pitch while in link mode clears pending selection
        setPendingFromId(null);
        return;
      }
      if (!pendingFromId) {
        // If step 0 has no previous beat, just set starting ball carrier directly
        if (activeStepIdx === 0) {
          const offset = hitPlayer.team === 'home' ? 0.015 : -0.015;
          updateActiveStep((s) => ({
            ...s,
            ball: {
              x: Math.max(0.04, Math.min(0.96, hitPlayer!.x + offset)),
              y: Math.max(0.04, Math.min(0.96, hitPlayer!.y + 0.007)),
              carrierId: hitPlayer!.id,
            },
          }));
        } else {
          setPendingFromId(hitPlayer.id);
        }
      } else {
        // Complete ball link: pendingFromId -> hitPlayer.id
        const fromId = pendingFromId;
        const toId = hitPlayer.id;
        const offset = hitPlayer.team === 'home' ? 0.015 : -0.015;
        const effectiveKind: BallTransferKind =
          fromId === toId ? 'carry' : transferKind === 'carry' ? 'pass' : transferKind;
        updateActiveStep((s) => ({
          ...s,
          ball: {
            x: Math.max(0.04, Math.min(0.96, hitPlayer!.x + offset)),
            y: Math.max(0.04, Math.min(0.96, hitPlayer!.y + 0.007)),
            carrierId: toId,
          },
          ballTransfer: {
            kind: effectiveKind,
            fromPlayerId: effectiveKind === 'ruck_recycle' ? null : fromId,
            toPlayerId: toId,
            peakZ: DEFAULT_TRANSFER_PEAK_Z[effectiveKind],
          },
        }));
        setPendingFromId(null);
      }
      return;
    }

    // Drag tool
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unsupported
    }
    if (hitPlayer) {
      dragRef.current = { kind: 'player', id: hitPlayer.id };
    } else if (Math.hypot(curr.ball.x - x, curr.ball.y - y) < 0.05) {
      dragRef.current = { kind: 'ball' };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isCoachEdit || isPlaying) return;
    const { x, y } = getNormalizedCoords(e);

    if (tool === 'arrow' && arrowDraftRef.current) {
      arrowDraftRef.current.x2 = x;
      arrowDraftRef.current.y2 = y;
      // Trigger redraw by nudging dummy state? Better: mutate directly on canvas ref update via small state
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        renderRugbyPitchFrame(ctx, {
          width: canvas.width,
          height: canvas.height,
          players: steps[activeStepIdx].players,
          ball: { ...steps[activeStepIdx].ball, z: 0 },
          drawings: [
            ...steps[activeStepIdx].drawings,
            { id: 'draft', kind: 'arrow', ...arrowDraftRef.current, color: drawColor },
          ],
          highlightPlayerId,
          pendingLinkFromId: pendingFromId,
        });
      }
      return;
    }

    if (tool === 'drag' && dragRef.current) {
      const target = dragRef.current;
      updateActiveStep((s) => {
        if (target.kind === 'ball') {
          return { ...s, ball: { x, y, carrierId: null } };
        }
        const nextPlayers = s.players.map((p) =>
          p.id === target.id ? { ...p, x, y } : p,
        );
        const carrierMoved = s.ball.carrierId === target.id;
        const movedPlayer = nextPlayers.find((p) => p.id === target.id);
        const nextBall =
          carrierMoved && movedPlayer
            ? {
                ...s.ball,
                x: Math.max(0.04, Math.min(0.96, movedPlayer.x + (movedPlayer.team === 'home' ? 0.015 : -0.015))),
                y: Math.max(0.04, Math.min(0.96, movedPlayer.y + 0.007)),
              }
            : s.ball;
        return { ...s, players: nextPlayers, ball: nextBall };
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    if (tool === 'arrow' && arrowDraftRef.current) {
      const draft = arrowDraftRef.current;
      arrowDraftRef.current = null;
      if (Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) >= 0.025) {
        updateActiveStep((s) => ({
          ...s,
          drawings: [
            ...s.drawings,
            {
              id: `arr-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              kind: 'arrow',
              ...draft,
              color: drawColor,
            },
          ],
        }));
      }
    }
    dragRef.current = null;
  };

  const handleAddStep = () => {
    const base = steps[activeStepIdx];
    const nextStep: PlayStep = {
      id: `step-${Date.now()}-${steps.length}`,
      label: `Phase ${steps.length + 1}`,
      durationSec: 1.0,
      players: base.players.map((p) => ({ ...p })),
      ball: { ...base.ball },
      ballTransfer: {
        kind: transferKind,
        fromPlayerId: base.ball.carrierId,
        toPlayerId: base.ball.carrierId,
        peakZ: DEFAULT_TRANSFER_PEAK_Z[transferKind],
      },
      drawings: [],
    };
    const insertIdx = activeStepIdx + 1;
    setSteps((prev) => [...prev.slice(0, insertIdx), nextStep, ...prev.slice(insertIdx)]);
    setActiveStepIdx(insertIdx);
    setIsPlaying(false);
    setPendingFromId(base.ball.carrierId);
    setTool('link');
  };

  const handleDuplicateStep = () => {
    const base = steps[activeStepIdx];
    const copy: PlayStep = {
      ...base,
      id: `step-${Date.now()}-dup`,
      label: `${base.label} (copy)`,
      players: base.players.map((p) => ({ ...p })),
      ball: { ...base.ball },
      ballTransfer: base.ballTransfer ? { ...base.ballTransfer } : null,
      drawings: base.drawings.map((d) =>
        d.kind === 'stroke' ? { ...d, points: d.points.map((pt) => ({ ...pt })) } : { ...d },
      ),
    };
    const insertIdx = activeStepIdx + 1;
    setSteps((prev) => [...prev.slice(0, insertIdx), copy, ...prev.slice(insertIdx)]);
    setActiveStepIdx(insertIdx);
  };

  const handleDeleteStep = () => {
    if (steps.length <= 1) return;
    setSteps((prev) => prev.filter((_, idx) => idx !== activeStepIdx));
    setActiveStepIdx((prev) => Math.max(0, prev - 1));
    setIsPlaying(false);
  };

  const handleSave = () => {
    onSavePlay?.(currentPlay);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleTogglePlay = () => {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (playTime >= totalDuration - 0.05) {
      setPlayTime(0);
    }
    setIsPlaying(true);
  };

  const handleExportVideo = async () => {
    if (exporting) {
      exportAbortRef.current?.abort();
      setExporting(false);
      return;
    }
    setExportError(null);
    setExportDone(null);
    setExportPct(0);
    setExportLabel('Preparing canvas…');
    setExporting(true);
    const ac = new AbortController();
    exportAbortRef.current = ac;
    try {
      const result = await exportPlayToVideo({
        play: currentPlay,
        highlightPlayerId,
        speed,
        signal: ac.signal,
        onProgress: (pct, lbl) => {
          setExportPct(pct);
          setExportLabel(lbl);
        },
      });
      setExportDone(`Saved ${result.filename}`);
      window.setTimeout(() => setExportDone(null), 4000);
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setExportError(err instanceof Error ? err.message : 'Could not export video.');
      }
    } finally {
      setExporting(false);
      exportAbortRef.current = null;
    }
  };

  const activeStep = steps[activeStepIdx] ?? steps[0];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isCoachEdit ? `Edit sequence: ${play.name}` : `Review play: ${play.name}`}
      className="fixed inset-0 z-[70] bg-[#F8FAFC] flex flex-col text-[#0F172A] overflow-hidden"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-2.5 bg-white border-b border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] shrink-0 overflow-x-auto">
        <div className="flex items-center gap-2.5 min-w-0 shrink-0">
          {isCoachEdit ? (
            <input
              type="text"
              aria-label="Play name"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              className="h-9 px-2.5 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] focus:bg-white focus:border-[#1A6FC4] focus:ring-2 focus:ring-[#62A9F1]/25 focus:outline-none text-sm font-display font-bold text-[#0F172A] w-48 sm:w-64"
            />
          ) : (
            <h2 className="font-display font-bold text-sm sm:text-base text-[#0F172A] truncate max-w-[260px]">
              {play.name}
            </h2>
          )}
          <span className="hidden md:inline text-xs text-[#64748B] whitespace-nowrap">
            {FORMATION_LABELS[play.anchorConfig.formation]} · {ZONE_LABELS[play.anchorConfig.zone]} ·{' '}
            <span className="font-mono-tabular">{steps.length} steps</span>
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleExportVideo}
            className={`h-9 px-3 rounded-lg text-xs font-semibold border flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              exporting
                ? 'bg-[#DC2626] hover:bg-[#B91C1C] text-white border-[#DC2626]'
                : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC]'
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>{exporting ? `Cancel (${exportPct}%)` : 'Download Video'}</span>
          </button>

          {isCoachEdit && onLoadToPitch && (
            <button
              type="button"
              onClick={() => onLoadToPitch(currentPlay, true)}
              className="h-9 px-3 rounded-lg bg-[#EBF4FE] border border-[#9EC8F8] hover:border-[#62A9F1] text-xs font-semibold text-[#1558B0] flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Radio className="w-3.5 h-3.5" />
              Run Live
            </button>
          )}

          {isCoachEdit && onSavePlay && (
            <button
              type="button"
              onClick={handleSave}
              className="h-9 px-3 rounded-lg bg-[#62A9F1] hover:bg-[#4B97E8] text-[#0D0D0D] text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              {savedNotice ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
              {savedNotice ? 'Saved' : 'Save Play'}
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close sequence player"
            className="h-9 px-2.5 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
          >
            <X className="w-4 h-4 text-[#475569]" />
            <span className="hidden sm:inline">Close</span>
          </button>
        </div>
      </div>

      {/* Export Status Bar */}
      {(exporting || exportDone || exportError) && (
        <div
          className={`px-4 py-1.5 text-xs font-medium flex items-center justify-between gap-2 shrink-0 border-b ${
            exportError
              ? 'bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]'
              : exportDone
                ? 'bg-[#EBF4FE] border-[#BFDBFE] text-[#1558B0]'
                : 'bg-white border-[#E2E8F0] text-[#475569]'
          }`}
        >
          <span className="truncate">
            {exportError || exportDone || `${exportLabel} · ${exportPct}%`}
          </span>
          {exporting && (
            <div className="w-36 h-1.5 rounded-full bg-[#E2E8F0] overflow-hidden shrink-0">
              <div
                className="h-full bg-[#1A6FC4] transition-all duration-100"
                style={{ width: `${exportPct}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3 p-3 sm:p-4 overflow-y-auto lg:overflow-hidden">
        {/* Canvas Stage */}
        <div className="flex-1 min-h-[220px] flex flex-col items-center justify-center gap-2.5">
          <div className="w-full max-w-5xl aspect-video rounded-2xl overflow-hidden border border-[#CBD5E1] bg-[#0B3D20] shadow-lg relative">
            <canvas
              ref={canvasRef}
              data-testid="sequence-canvas"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className={`block w-full h-full touch-gamepad ${
                isCoachEdit && !isPlaying
                  ? tool === 'drag'
                    ? 'cursor-grab active:cursor-grabbing'
                    : 'cursor-crosshair'
                  : 'cursor-default'
              }`}
            />

            {/* Step Caption Overlay */}
            <div className="pointer-events-none absolute bottom-2.5 left-1/2 -translate-x-1/2 px-3.5 py-1 rounded-xl bg-white/95 border border-white/80 text-xs font-semibold text-[#0F172A] shadow-md backdrop-blur-sm max-w-[92%] truncate">
              <span className="font-mono-tabular font-bold text-[#1A6FC4] mr-2">
                {evaluatedFrame.stepIndex + 1}/{steps.length}
              </span>
              {evaluatedFrame.label || play.name}
            </div>
          </div>

          {/* Playback Controls Row */}
          <div className="w-full max-w-5xl flex flex-wrap items-center gap-2 px-1">
            <button
              type="button"
              onClick={handleTogglePlay}
              className="h-10 px-4 rounded-xl bg-[#62A9F1] hover:bg-[#4B97E8] text-[#0D0D0D] text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs transition-colors"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-4 h-4" />
                  Pause
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-current" />
                  {playTime >= totalDuration - 0.05 ? 'Replay' : 'Play'}
                </>
              )}
            </button>

            <div className="flex items-center gap-0.5 p-1 rounded-xl bg-[#F1F5F9] border border-[#E2E8F0]">
              {[0.5, 1].map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => setSpeed(spd)}
                  className={`h-8 px-2.5 rounded-lg font-mono-tabular text-xs font-semibold cursor-pointer transition-all ${
                    speed === spd
                      ? 'bg-white text-[#1558B0] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>

            <input
              type="range"
              aria-label="Sequence timeline scrubber"
              min={0}
              max={Math.max(0.1, totalDuration)}
              step={0.05}
              value={Math.min(totalDuration, playTime)}
              onChange={(e) => {
                setIsPlaying(false);
                const t = Number(e.target.value);
                setPlayTime(t);
                const ev = evaluatePlayAtTime(steps, t);
                setActiveStepIdx(ev.stepIndex);
              }}
              className="flex-1 min-w-[120px] accent-[#1A6FC4]"
            />

            <span className="font-mono-tabular text-xs font-medium text-[#475569] whitespace-nowrap">
              {playTime.toFixed(1)}s / {totalDuration.toFixed(1)}s
            </span>
          </div>
        </div>

        {/* Right Side Inspector: Authoring Tools (Coach) or Step Notes (Player) */}
        <div className="w-full lg:w-72 shrink-0 bg-white border border-[#E2E8F0] rounded-2xl p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col gap-3 overflow-y-auto max-h-[340px] lg:max-h-full">
          {isCoachEdit ? (
            <>
              <div>
                <div className="text-xs font-semibold text-[#475569] mb-1.5">Pad Tool</div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setTool('drag');
                      setPendingFromId(null);
                    }}
                    className={`h-10 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                      tool === 'drag'
                        ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1] font-bold'
                        : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1]'
                    }`}
                  >
                    <Hand className="w-3.5 h-3.5" />
                    Drag
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTool('link');
                      setPendingFromId(null);
                    }}
                    className={`h-10 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                      tool === 'link'
                        ? 'bg-[#FACC15] text-[#0D0D0D] border-[#EAB308] font-bold'
                        : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#EAB308]'
                    }`}
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    Ball Link
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTool('arrow');
                      setPendingFromId(null);
                    }}
                    className={`h-10 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                      tool === 'arrow'
                        ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1] font-bold'
                        : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1]'
                    }`}
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                    Arrow
                  </button>
                </div>

                {tool === 'link' && (
                  <p className="mt-2 px-2.5 py-1.5 rounded-lg bg-[#FEFCE8] border border-[#FDE047] text-[11px] font-medium text-[#854D0E]">
                    {activeStepIdx === 0
                      ? 'Tap the player holding the ball to start.'
                      : pendingFromId
                        ? `From ${formatPlayerTag(pendingFromId)} — now tap the receiving jersey.`
                        : 'Tap passer jersey, then receiver jersey to link the ball.'}
                  </p>
                )}

                {tool === 'arrow' && (
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {DRAW_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          aria-label={`Arrow color ${c}`}
                          onClick={() => setDrawColor(c)}
                          className={`w-6 h-6 rounded-full border-2 cursor-pointer transition-transform ${
                            drawColor === c
                              ? 'border-[#0F172A] ring-2 ring-[#62A9F1] scale-110'
                              : 'border-[#CBD5E1]'
                          }`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={activeStep.drawings.length === 0}
                      onClick={() =>
                        updateActiveStep((s) => ({ ...s, drawings: s.drawings.slice(0, -1) }))
                      }
                      className="h-8 px-2.5 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#62A9F1] disabled:opacity-40 text-xs font-semibold text-[#0F172A] flex items-center gap-1 cursor-pointer"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      Undo
                    </button>
                  </div>
                )}
              </div>

              {activeStepIdx > 0 && (
                <div className="border-t border-[#E2E8F0] pt-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between text-xs gap-1">
                    <span className="font-semibold text-[#475569]">Ball Transfer</span>
                    <span className="font-mono-tabular font-semibold text-[#854D0E] bg-[#FEFCE8] border border-[#FEF08A] px-1.5 py-0.5 rounded">
                      {activeStep.ballTransfer
                        ? `${formatPlayerTag(activeStep.ballTransfer.fromPlayerId)} → ${formatPlayerTag(activeStep.ballTransfer.toPlayerId)}`
                        : 'Unlinked'}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {TRANSFER_OPTIONS.map((tk) => (
                      <button
                        key={tk}
                        type="button"
                        onClick={() => {
                          setTransferKind(tk);
                          if (activeStep.ballTransfer) {
                            updateActiveStep((s) => ({
                              ...s,
                              ballTransfer: s.ballTransfer
                                ? {
                                    ...s.ballTransfer,
                                    kind: tk,
                                    fromPlayerId:
                                      tk === 'ruck_recycle' ? null : s.ballTransfer.fromPlayerId,
                                    peakZ: DEFAULT_TRANSFER_PEAK_Z[tk],
                                  }
                                : null,
                            }));
                          }
                        }}
                        className={`h-8 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                          (activeStep.ballTransfer?.kind ?? transferKind) === tk
                            ? 'bg-[#EBF4FE] text-[#1558B0] border-[#62A9F1]'
                            : 'bg-white text-[#475569] border-[#CBD5E1] hover:border-[#62A9F1]'
                        }`}
                      >
                        {TRANSFER_LABELS[tk]}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="border-t border-[#E2E8F0] pt-3 flex flex-col gap-2">
                <label className="text-xs font-semibold text-[#475569]" htmlFor="step-cue-input">
                  Step {activeStepIdx + 1} Cue Caption
                </label>
                <input
                  id="step-cue-input"
                  type="text"
                  value={activeStep.label}
                  onChange={(e) =>
                    updateActiveStep((s) => ({ ...s, label: e.target.value.slice(0, 80) }))
                  }
                  placeholder="e.g. #9 plays #6; #12 & #13 clear"
                  className="h-9 px-2.5 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] focus:bg-white focus:border-[#1A6FC4] focus:ring-2 focus:ring-[#62A9F1]/25 focus:outline-none text-xs text-[#0F172A] placeholder:text-[#94A3B8]"
                />
                {activeStepIdx > 0 && (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-[#64748B]">Duration</span>
                    <input
                      type="range"
                      min={0.5}
                      max={3.5}
                      step={0.1}
                      value={activeStep.durationSec}
                      onChange={(e) =>
                        updateActiveStep((s) => ({ ...s, durationSec: Number(e.target.value) }))
                      }
                      className="flex-1 accent-[#1A6FC4]"
                    />
                    <span className="font-mono-tabular text-xs font-semibold text-[#0F172A] w-9 text-right">
                      {activeStep.durationSec.toFixed(1)}s
                    </span>
                  </div>
                )}
              </div>

              <div className="border-t border-[#E2E8F0] pt-3 flex flex-col gap-1.5">
                <label className="text-xs font-semibold text-[#475569]" htmlFor="play-notes-input">
                  Coaching Notes
                </label>
                <textarea
                  id="play-notes-input"
                  rows={2}
                  value={draftNotes}
                  onChange={(e) => setDraftNotes(e.target.value.slice(0, 180))}
                  placeholder="Key roles, spacing cues..."
                  className="p-2 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] focus:bg-white focus:border-[#1A6FC4] focus:ring-2 focus:ring-[#62A9F1]/25 focus:outline-none text-xs text-[#0F172A] placeholder:text-[#94A3B8] resize-none"
                />
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-3">
              <div>
                <h3 className="font-display font-bold text-sm text-[#0F172A]">Coaching Notes</h3>
                <p className="mt-1 text-xs text-[#475569] leading-relaxed">
                  {play.notes || 'Watch each phase unfold, or download the video to review before training.'}
                </p>
              </div>
              <div className="border-t border-[#E2E8F0] pt-3 flex flex-col gap-1.5">
                <div className="text-xs font-semibold text-[#475569] mb-1">Ball Sequence</div>
                {steps.map((s, idx) => {
                  const active = evaluatedFrame.stepIndex === idx;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => jumpToStep(idx)}
                      className={`text-left px-2.5 py-2 rounded-xl border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#EBF4FE] border-[#62A9F1] text-[#0F172A]'
                          : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569] hover:border-[#CBD5E1]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-mono-tabular font-bold text-[#1A6FC4]">
                          Step {idx + 1}
                        </span>
                        {s.ballTransfer && s.ballTransfer.kind !== 'none' && (
                          <span className="text-[#854D0E] font-semibold">
                            {TRANSFER_LABELS[s.ballTransfer.kind]}
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-medium mt-0.5 truncate">{s.label}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Step Timeline (Coach Edit & Quick Jump) */}
      <div className="px-3 sm:px-4 py-2.5 bg-white border-t border-[#E2E8F0] flex items-center gap-2 overflow-x-auto shrink-0">
        {steps.map((s, idx) => {
          const isCurrent = isPlaying
            ? evaluatedFrame.stepIndex === idx
            : activeStepIdx === idx;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => jumpToStep(idx)}
              className={`h-9 px-3 rounded-xl border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                isCurrent
                  ? 'bg-[#62A9F1] text-[#0D0D0D] border-[#62A9F1] font-bold shadow-xs'
                  : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC]'
              }`}
            >
              <span className="font-mono-tabular font-bold">{idx + 1}</span>
              <span className="max-w-[120px] truncate">{s.label || `Step ${idx + 1}`}</span>
            </button>
          );
        })}

        {isCoachEdit && (
          <div className="flex items-center gap-1.5 pl-2 border-l border-[#E2E8F0] shrink-0">
            <button
              type="button"
              onClick={handleAddStep}
              className="h-9 px-3 rounded-xl bg-[#EBF4FE] border border-[#9EC8F8] hover:border-[#62A9F1] text-xs font-semibold text-[#1558B0] flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Step
            </button>
            <button
              type="button"
              onClick={handleDuplicateStep}
              title="Duplicate current step"
              aria-label="Duplicate current step"
              className="h-9 w-9 rounded-xl bg-white border border-[#CBD5E1] hover:border-[#62A9F1] hover:bg-[#F8FAFC] text-[#475569] hover:text-[#0F172A] flex items-center justify-center cursor-pointer transition-colors"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={steps.length <= 1}
              onClick={handleDeleteStep}
              title="Delete current step"
              aria-label="Delete current step"
              className="h-9 w-9 rounded-xl bg-white border border-[#CBD5E1] hover:border-[#FCA5A5] hover:bg-[#FEF2F2] disabled:opacity-40 text-[#475569] hover:text-[#DC2626] flex items-center justify-center cursor-pointer transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
