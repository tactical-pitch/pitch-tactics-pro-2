import React, { useEffect, useRef } from 'react';
import {
  type DrawingColor,
  type PitchPlayer,
  type RoomStatePayload,
  type TelestratorDrawing,
  COLORS,
  PITCH_BOUNDS,
} from '../shared/types';

export type PitchInteractionMode =
  | 'none'
  | 'tap_ball'
  | 'coach_drag'
  | 'coach_arrow'
  | 'coach_pen';

interface PitchCanvasProps {
  roomState: RoomStatePayload;
  selfClientId?: string | null;
  interactionMode?: PitchInteractionMode;
  drawColor?: DrawingColor;
  compactLabels?: boolean;
  onTapPitch?: (x: number, y: number) => void;
  onCoachDragEntity?: (entityType: 'player' | 'ball', id: string | undefined, x: number, y: number) => void;
  onCoachAddDrawing?: (drawing: TelestratorDrawing) => void;
}

interface SmoothPos {
  x: number;
  y: number;
}

export const PitchCanvas: React.FC<PitchCanvasProps> = ({
  roomState,
  selfClientId = null,
  interactionMode = 'none',
  drawColor = '#FACC15',
  compactLabels = false,
  onTapPitch,
  onCoachDragEntity,
  onCoachAddDrawing,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const targetStateRef = useRef<RoomStatePayload>(roomState);
  targetStateRef.current = roomState;

  const selfIdRef = useRef(selfClientId);
  selfIdRef.current = selfClientId;

  const compactRef = useRef(compactLabels);
  compactRef.current = compactLabels;

  // Smoothly interpolated positions for 60fps rendering
  const smoothPlayersRef = useRef<Map<string, SmoothPos>>(new Map());
  const smoothBallRef = useRef<{ x: number; y: number; z: number }>({
    x: roomState.ball.x,
    y: roomState.ball.y,
    z: roomState.ball.z,
  });

  // In-progress coach drawing / dragging state
  const activeDragRef = useRef<{
    type: 'player' | 'ball';
    id?: string;
    lastSentAt: number;
  } | null>(null);

  const activeArrowRef = useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const activeStrokeRef = useRef<Array<{ x: number; y: number }> | null>(null);

  useEffect(() => {
    let rafId = 0;

    const renderFrame = () => {
      const canvas = canvasRef.current;
      if (!canvas) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(rect.width * dpr);
      const targetH = Math.round(rect.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      const w = canvas.width;
      const h = canvas.height;
      const state = targetStateRef.current;
      const isReplayOrPaused = state.mode !== 'LIVE';
      const lerpFactor = isReplayOrPaused ? 0.55 : 0.38;

      // Interpolate players
      const smoothMap = smoothPlayersRef.current;
      const seenIds = new Set<string>();
      for (const p of state.players) {
        seenIds.add(p.id);
        const curr = smoothMap.get(p.id);
        if (!curr) {
          smoothMap.set(p.id, { x: p.x, y: p.y });
        } else {
          const dist = Math.hypot(p.x - curr.x, p.y - curr.y);
          if (dist > 0.25) {
            // Instant snap on formation reset
            curr.x = p.x;
            curr.y = p.y;
          } else {
            curr.x += (p.x - curr.x) * lerpFactor;
            curr.y += (p.y - curr.y) * lerpFactor;
          }
        }
      }
      for (const key of smoothMap.keys()) {
        if (!seenIds.has(key)) smoothMap.delete(key);
      }

      // Interpolate ball
      const sb = smoothBallRef.current;
      const ballDist = Math.hypot(state.ball.x - sb.x, state.ball.y - sb.y);
      if (ballDist > 0.3) {
        sb.x = state.ball.x;
        sb.y = state.ball.y;
        sb.z = state.ball.z;
      } else {
        sb.x += (state.ball.x - sb.x) * 0.45;
        sb.y += (state.ball.y - sb.y) * 0.45;
        sb.z += (state.ball.z - sb.z) * 0.45;
      }

      // 1. Surround Turf
      ctx.fillStyle = COLORS.TURF_SURROUND;
      ctx.fillRect(0, 0, w, h);

      // 2. Mowed Vertical Turf Stripes (10 stripes across main field 0.10..0.90 + in-goal extension)
      const leftX = PITCH_BOUNDS.DEAD_BALL_LEFT * w;
      const rightX = PITCH_BOUNDS.DEAD_BALL_RIGHT * w;
      const topY = PITCH_BOUNDS.TOUCH_TOP * h;
      const bottomY = PITCH_BOUNDS.TOUCH_BOTTOM * h;
      const fieldH = bottomY - topY;

      const tryLeftX = PITCH_BOUNDS.TRY_LEFT * w;
      const tryRightX = PITCH_BOUNDS.TRY_RIGHT * w;
      const stripeW = (tryRightX - tryLeftX) / 10;

      // Left in-goal (dark stripe matching parity)
      ctx.fillStyle = COLORS.TURF_STRIPE_DARK;
      ctx.fillRect(leftX, topY, tryLeftX - leftX, fieldH);

      // 10 alternating vertical stripes left-to-right
      for (let i = 0; i < 10; i++) {
        ctx.fillStyle = i % 2 === 0 ? COLORS.TURF_STRIPE_LIGHT : COLORS.TURF_STRIPE_DARK;
        ctx.fillRect(tryLeftX + i * stripeW, topY, stripeW + 0.5, fieldH);
      }

      // Right in-goal (light stripe continuing parity)
      ctx.fillStyle = COLORS.TURF_STRIPE_LIGHT;
      ctx.fillRect(tryRightX, topY, rightX - tryRightX, fieldH);

      // 3. Field Markings
      const lineAlpha = 'rgba(255, 255, 255, 0.88)';
      const dashedAlpha = 'rgba(255, 255, 255, 0.58)';
      const lineWidth = Math.max(1.25, w * 0.0017);

      ctx.strokeStyle = lineAlpha;
      ctx.lineWidth = lineWidth;
      ctx.setLineDash([]);

      // Outer perimeter (dead-ball lines X=0.03 & 0.97, touchlines Y=0.05 & 0.95)
      ctx.strokeRect(leftX, topY, rightX - leftX, fieldH);

      // Solid vertical lines: Try lines (0.10, 0.90), 22m lines (0.276, 0.724), Halfway (0.50)
      const solidVerticals = [
        PITCH_BOUNDS.TRY_LEFT,
        PITCH_BOUNDS.TWENTY_TWO_LEFT,
        PITCH_BOUNDS.HALFWAY,
        PITCH_BOUNDS.TWENTY_TWO_RIGHT,
        PITCH_BOUNDS.TRY_RIGHT,
      ];
      for (const vx of solidVerticals) {
        const px = vx * w;
        ctx.beginPath();
        ctx.moveTo(px, topY);
        ctx.lineTo(px, bottomY);
        ctx.stroke();
      }

      // Center kickoff spot
      ctx.fillStyle = lineAlpha;
      ctx.beginPath();
      ctx.arc(PITCH_BOUNDS.HALFWAY * w, 0.5 * h, Math.max(2.5, w * 0.0032), 0, Math.PI * 2);
      ctx.fill();

      // Dashed vertical lines: 5m (0.14, 0.86), 10m (0.42, 0.58)
      ctx.strokeStyle = dashedAlpha;
      ctx.lineWidth = Math.max(1, w * 0.0013);
      ctx.setLineDash([Math.max(4, w * 0.006), Math.max(4, w * 0.006)]);
      const dashedVerticals = [
        PITCH_BOUNDS.FIVE_M_LEFT,
        PITCH_BOUNDS.TEN_M_LEFT,
        PITCH_BOUNDS.TEN_M_RIGHT,
        PITCH_BOUNDS.FIVE_M_RIGHT,
      ];
      for (const vx of dashedVerticals) {
        const px = vx * w;
        ctx.beginPath();
        ctx.moveTo(px, topY);
        ctx.lineTo(px, bottomY);
        ctx.stroke();
      }

      // Dashed horizontal 5m & 15m tramlines between try lines (Y = 0.12, 0.26, 0.74, 0.88)
      const tramYs = [
        PITCH_BOUNDS.TRAM_TOP_5,
        PITCH_BOUNDS.TRAM_TOP_15,
        PITCH_BOUNDS.TRAM_BOTTOM_15,
        PITCH_BOUNDS.TRAM_BOTTOM_5,
      ];
      for (const hy of tramYs) {
        const py = hy * h;
        ctx.beginPath();
        ctx.moveTo(tryLeftX, py);
        ctx.lineTo(tryRightX, py);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Clear pitch distance markers along top touchline
      if (!compactRef.current) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
        ctx.font = `700 ${Math.max(9, Math.round(w * 0.0088))}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        const labels: Array<[number, string]> = [
          [PITCH_BOUNDS.TRY_LEFT, 'OWN TRY'],
          [PITCH_BOUNDS.FIVE_M_LEFT, '5'],
          [PITCH_BOUNDS.TWENTY_TWO_LEFT, 'OWN 22'],
          [PITCH_BOUNDS.TEN_M_LEFT, '10'],
          [PITCH_BOUNDS.HALFWAY, '50'],
          [PITCH_BOUNDS.TEN_M_RIGHT, '10'],
          [PITCH_BOUNDS.TWENTY_TWO_RIGHT, 'OPP 22'],
          [PITCH_BOUNDS.FIVE_M_RIGHT, '5'],
          [PITCH_BOUNDS.TRY_RIGHT, 'OPP TRY'],
        ];
        for (const [lx, text] of labels) {
          ctx.fillText(text, lx * w, topY - Math.max(3, h * 0.008));
        }
      } else if (w >= 240) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
        ctx.font = `700 ${Math.max(7.5, Math.round(w * 0.02))}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        const shortLabels: Array<[number, string]> = [
          [PITCH_BOUNDS.TRY_LEFT, 'TRY'],
          [PITCH_BOUNDS.TWENTY_TWO_LEFT, '22'],
          [PITCH_BOUNDS.HALFWAY, '50'],
          [PITCH_BOUNDS.TWENTY_TWO_RIGHT, '22'],
          [PITCH_BOUNDS.TRY_RIGHT, 'TRY'],
        ];
        for (const [lx, text] of shortLabels) {
          ctx.fillText(text, lx * w, topY - Math.max(2, h * 0.008));
        }
      }

      // 4. White Goalposts on both try lines (X=0.10 & 0.90) at Y=0.45 and 0.55
      const drawGoalpost = (gxNorm: number, outwardDir: number) => {
        const gx = gxNorm * w;
        const gy1 = PITCH_BOUNDS.GOALPOST_TOP_Y * h;
        const gy2 = PITCH_BOUNDS.GOALPOST_BOTTOM_Y * h;
        const postR = Math.max(3, w * 0.0042);

        // Crossbar shadow & bar
        ctx.strokeStyle = 'rgba(6, 18, 41, 0.45)';
        ctx.lineWidth = Math.max(3, w * 0.0036);
        ctx.beginPath();
        ctx.moveTo(gx, gy1);
        ctx.lineTo(gx, gy2);
        ctx.stroke();

        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = Math.max(2, w * 0.0024);
        ctx.beginPath();
        ctx.moveTo(gx, gy1);
        ctx.lineTo(gx, gy2);
        ctx.stroke();

        // Angled uprights visual hint
        const tipX = gx + outwardDir * Math.max(6, w * 0.007);
        ctx.lineWidth = Math.max(1.5, w * 0.0018);
        ctx.beginPath();
        ctx.moveTo(gx, gy1);
        ctx.lineTo(tipX, gy1);
        ctx.moveTo(gx, gy2);
        ctx.lineTo(tipX, gy2);
        ctx.stroke();

        // Post pads
        for (const gy of [gy1, gy2]) {
          ctx.fillStyle = '#FFFFFF';
          ctx.strokeStyle = COLORS.BLACK_DEEP;
          ctx.lineWidth = Math.max(1.2, w * 0.0015);
          ctx.beginPath();
          ctx.arc(gx, gy, postR, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      };
      drawGoalpost(PITCH_BOUNDS.TRY_LEFT, -1);
      drawGoalpost(PITCH_BOUNDS.TRY_RIGHT, 1);

      // 5. Telestrator Drawings (underneath player tokens slightly or over field)
      const drawArrow = (x1: number, y1: number, x2: number, y2: number, color: string) => {
        const px1 = x1 * w;
        const py1 = y1 * h;
        const px2 = x2 * w;
        const py2 = y2 * h;
        const dx = px2 - px1;
        const dy = py2 - py1;
        const len = Math.hypot(dx, dy);
        if (len < 4) return;
        const angle = Math.atan2(dy, dx);
        const headLen = Math.max(10, w * 0.014);

        ctx.save();
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = Math.max(2.5, w * 0.0032);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        ctx.beginPath();
        ctx.moveTo(px1, py1);
        ctx.lineTo(px2 - Math.cos(angle) * (headLen * 0.6), py2 - Math.sin(angle) * (headLen * 0.6));
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(px2, py2);
        ctx.lineTo(
          px2 - headLen * Math.cos(angle - Math.PI / 6),
          py2 - headLen * Math.sin(angle - Math.PI / 6),
        );
        ctx.lineTo(
          px2 - headLen * Math.cos(angle + Math.PI / 6),
          py2 - headLen * Math.sin(angle + Math.PI / 6),
        );
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      };

      const drawStroke = (points: Array<{ x: number; y: number }>, color: string) => {
        if (points.length < 2) return;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(2.5, w * 0.0032);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(points[0].x * w, points[0].y * h);
        for (let i = 1; i < points.length - 1; i++) {
          const xc = ((points[i].x + points[i + 1].x) / 2) * w;
          const yc = ((points[i].y + points[i + 1].y) / 2) * h;
          ctx.quadraticCurveTo(points[i].x * w, points[i].y * h, xc, yc);
        }
        const last = points[points.length - 1];
        ctx.lineTo(last.x * w, last.y * h);
        ctx.stroke();
        ctx.restore();
      };

      for (const drawing of state.drawings) {
        if (drawing.kind === 'arrow') {
          drawArrow(drawing.x1, drawing.y1, drawing.x2, drawing.y2, drawing.color);
        } else {
          drawStroke(drawing.points, drawing.color);
        }
      }

      if (activeArrowRef.current) {
        drawArrow(
          activeArrowRef.current.x1,
          activeArrowRef.current.y1,
          activeArrowRef.current.x2,
          activeArrowRef.current.y2,
          drawColor,
        );
      }
      if (activeStrokeRef.current) {
        drawStroke(activeStrokeRef.current, drawColor);
      }

      // 6. Player Jersey Tokens
      const tokenRadius = Math.max(7.5 * dpr, Math.min(18 * dpr, w * 0.0135));
      const selfId = selfIdRef.current;

      // Identify self team for connected teammate highlight ring
      const selfPlayer = selfId
        ? state.players.find((pl) => pl.controlledByClientId === selfId)
        : undefined;

      for (const p of state.players) {
        const pos = smoothMap.get(p.id) ?? { x: p.x, y: p.y };
        const cx = pos.x * w;
        const cy = pos.y * h;
        const isSelf = Boolean(selfId && p.controlledByClientId === selfId);
        const isConnected = Boolean(p.controlledByClientId);
        const isCarrier = state.ball.carrierId === p.id;
        const isSameTeamMate = Boolean(
          selfPlayer && !isSelf && isConnected && p.team === selfPlayer.team,
        );

        // Ball Carrier Gold Glow
        if (isCarrier) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, cy, tokenRadius * 1.48, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(250, 204, 21, 0.28)';
          ctx.fill();
          ctx.lineWidth = Math.max(2, tokenRadius * 0.2);
          ctx.strokeStyle = COLORS.GOLD;
          ctx.stroke();
          ctx.restore();
        }

        // Self Highlight Ring ("You"): #061229 dark halo + #FFFFFF crisp ring
        if (isSelf) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, cy, tokenRadius * 1.38, 0, Math.PI * 2);
          ctx.strokeStyle = COLORS.BLACK_DEEP;
          ctx.lineWidth = Math.max(3.5, tokenRadius * 0.34);
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx, cy, tokenRadius * 1.24, 0, Math.PI * 2);
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = Math.max(2, tokenRadius * 0.18);
          ctx.stroke();
          ctx.restore();
        } else if (isConnected || isSameTeamMate) {
          // Connected Teammate / Active Player Gold Ring (#FACC15)
          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, cy, tokenRadius * 1.24, 0, Math.PI * 2);
          ctx.strokeStyle = COLORS.GOLD;
          ctx.lineWidth = Math.max(1.8, tokenRadius * 0.16);
          ctx.stroke();
          ctx.restore();
        }

        // Token shadow
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy + tokenRadius * 0.14, tokenRadius, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(6, 18, 41, 0.42)';
        ctx.fill();
        ctx.restore();

        // Jersey circle
        ctx.beginPath();
        ctx.arc(cx, cy, tokenRadius, 0, Math.PI * 2);
        ctx.fillStyle = p.team === 'home' ? COLORS.HOME_JERSEY : COLORS.AWAY_JERSEY;
        ctx.fill();
        ctx.lineWidth = Math.max(1.5, tokenRadius * 0.12);
        ctx.strokeStyle = p.team === 'home' ? COLORS.BLACK_DEEP : '#7F1D1D';
        ctx.stroke();

        // Jersey number
        ctx.fillStyle = p.team === 'home' ? COLORS.HOME_NUMBER : COLORS.AWAY_NUMBER;
        ctx.font = `700 ${Math.round(tokenRadius * 0.96)}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(p.jersey), cx, cy + 0.5);

        // Connected player name tag below token (visible on TV and Pitch+Pad split screen)
        if (isConnected && p.controllerName) {
          const cleanName = p.controllerName.trim();
          const shortName =
            compactRef.current && cleanName.length > 12
              ? `${cleanName.slice(0, 11)}…`
              : cleanName;
          const label = isSelf ? `${shortName} (You)` : shortName;
          const namePx = Math.max(
            Math.round((compactRef.current ? 8.5 : 9.5) * dpr),
            Math.round(tokenRadius * (compactRef.current ? 0.72 : 0.68)),
          );
          ctx.font = `600 ${namePx}px "DM Sans", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.lineWidth = Math.max(2.5, namePx * 0.28);
          ctx.strokeStyle = 'rgba(6, 18, 41, 0.92)';
          const labelY = cy + tokenRadius + Math.max(2, Math.round(2 * dpr));
          ctx.strokeText(label, cx, labelY);
          ctx.fillStyle = isSelf ? '#FFFFFF' : COLORS.GOLD;
          ctx.fillText(label, cx, labelY);
        }
      }

      // 7. Rugby Ball (Tilted White Oval with #061229 Dark Navy Outline)
      const bx = sb.x * w;
      const by = sb.y * h;
      const ballZ = Math.max(0, sb.z);

      // Ground shadow when airborne
      if (ballZ > 0.02) {
        ctx.save();
        ctx.translate(bx, by + tokenRadius * 0.2);
        ctx.rotate(-0.35);
        ctx.scale(1, 0.6);
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(5, tokenRadius * 0.55 * (1 - ballZ * 0.25)), 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(6, 18, 41, 0.38)';
        ctx.fill();
        ctx.restore();
      }

      const liftPx = ballZ * tokenRadius * 1.9;
      const scaleBoost = 1 + ballZ * 0.42;
      const rx = Math.max(6.5, tokenRadius * 0.62) * scaleBoost;
      const ry = rx * 0.62;

      ctx.save();
      ctx.translate(bx, by - liftPx);
      ctx.rotate(-0.42);

      // Oval fill & outline
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = Math.max(1.8, rx * 0.2);
      ctx.strokeStyle = COLORS.BLACK_DEEP;
      ctx.stroke();

      // Subtle center seam stitch
      ctx.beginPath();
      ctx.moveTo(-rx * 0.45, 0);
      ctx.lineTo(rx * 0.45, 0);
      ctx.lineWidth = Math.max(1, rx * 0.11);
      ctx.strokeStyle = COLORS.BLACK_DEEP;
      ctx.stroke();

      ctx.restore();

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [drawColor]);

  // Helper to convert pointer coordinates to normalized [0..1]
  const getNormalizedCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0.5, y: 0.5 };
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0.02, Math.min(0.98, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0.02, Math.min(0.98, (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (interactionMode === 'none') return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unsupported for this event source
    }
    const { x, y } = getNormalizedCoords(e);

    if (interactionMode === 'tap_ball') {
      onTapPitch?.(x, y);
      return;
    }

    if (interactionMode === 'coach_drag') {
      const state = targetStateRef.current;
      // Check ball first if close
      const ballDist = Math.hypot(state.ball.x - x, state.ball.y - y);
      if (ballDist < 0.035 && !state.ball.carrierId) {
        activeDragRef.current = { type: 'ball', lastSentAt: 0 };
        return;
      }

      // Check closest player
      let best: PitchPlayer | null = null;
      let minDist = 0.042;
      for (const p of state.players) {
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < minDist) {
          minDist = d;
          best = p;
        }
      }
      if (best) {
        activeDragRef.current = { type: 'player', id: best.id, lastSentAt: 0 };
      } else if (ballDist < 0.05) {
        activeDragRef.current = { type: 'ball', lastSentAt: 0 };
      }
      return;
    }

    if (interactionMode === 'coach_arrow') {
      activeArrowRef.current = { x1: x, y1: y, x2: x, y2: y };
      return;
    }

    if (interactionMode === 'coach_pen') {
      activeStrokeRef.current = [{ x, y }];
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (interactionMode === 'none') return;
    const { x, y } = getNormalizedCoords(e);

    if (interactionMode === 'coach_drag' && activeDragRef.current) {
      const now = performance.now();
      if (now - activeDragRef.current.lastSentAt >= 32) {
        activeDragRef.current.lastSentAt = now;
        onCoachDragEntity?.(activeDragRef.current.type, activeDragRef.current.id, x, y);
      }
      return;
    }

    if (interactionMode === 'coach_arrow' && activeArrowRef.current) {
      activeArrowRef.current.x2 = x;
      activeArrowRef.current.y2 = y;
      return;
    }

    if (interactionMode === 'coach_pen' && activeStrokeRef.current) {
      const pts = activeStrokeRef.current;
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(x - last.x, y - last.y) >= 0.008) {
        pts.push({ x, y });
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (interactionMode === 'none') return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if not captured
    }
    const { x, y } = getNormalizedCoords(e);

    if (interactionMode === 'coach_drag' && activeDragRef.current) {
      onCoachDragEntity?.(activeDragRef.current.type, activeDragRef.current.id, x, y);
      activeDragRef.current = null;
      return;
    }

    if (interactionMode === 'coach_arrow' && activeArrowRef.current) {
      const { x1, y1 } = activeArrowRef.current;
      activeArrowRef.current = null;
      if (Math.hypot(x - x1, y - y1) >= 0.02) {
        onCoachAddDrawing?.({
          id: `arr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: 'arrow',
          x1,
          y1,
          x2: x,
          y2: y,
          color: drawColor,
        });
      }
      return;
    }

    if (interactionMode === 'coach_pen' && activeStrokeRef.current) {
      const pts = activeStrokeRef.current;
      activeStrokeRef.current = null;
      if (pts.length >= 2) {
        onCoachAddDrawing?.({
          id: `str-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: 'stroke',
          points: pts,
          color: drawColor,
        });
      }
    }
  };

  const cursorClass =
    interactionMode === 'coach_drag'
      ? 'cursor-grab active:cursor-grabbing'
      : interactionMode === 'coach_arrow' ||
          interactionMode === 'coach_pen' ||
          interactionMode === 'tap_ball'
        ? 'cursor-crosshair'
        : 'cursor-default';

  return (
    <canvas
      ref={canvasRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className={`block w-full h-full touch-gamepad ${cursorClass}`}
    />
  );
};
