import {
  type BallTransfer,
  type PlayStepPlayer,
  type TelestratorDrawing,
  COLORS,
  PITCH_BOUNDS,
} from '../shared/types';

export interface RenderPitchOptions {
  width: number;
  height: number;
  players: PlayStepPlayer[];
  ball: { x: number; y: number; z: number; carrierId: string | null };
  drawings?: TelestratorDrawing[];
  highlightPlayerId?: string | null;
  pendingLinkFromId?: string | null;
  activeTransfer?: BallTransfer | null;
  transferPreview?: {
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    kind: BallTransfer['kind'];
    stepNumber?: number;
  } | null;
  compact?: boolean;
  bannerTitle?: string;
  bannerSubtitle?: string;
  topOffsetPx?: number;
  bottomOffsetPx?: number;
  /** Optional drone-cam metadata per player id (shoulder chevron, trails, spotlight) */
  playerMeta?: Record<
    string,
    {
      headingRad?: number;
      isSpotlight?: boolean;
      isDimmed?: boolean;
      isDecoy?: boolean;
      isHesitating?: boolean;
      roleLabel?: string;
      trail?: Array<{ x: number; y: number; alpha: number }>;
    }
  >;
  /** Optional toggleable defender markers (full 15v15 spatial defenders) */
  defenders?: Array<
    PlayStepPlayer & {
      headingRad?: number;
      isHesitating?: boolean;
      isLocked?: boolean;
      role?: string;
      trail?: Array<{ x: number; y: number; alpha: number }>;
    }
  >;
  /** Optional live gainline normalized X position */
  gainlineX?: number;
  /** Optional full running curve when Player Mode spotlights one jersey */
  spotlightCurve?: Array<{ x: number; y: number }>;
  /** Optional active ruck breakdown glow */
  activeRuck?: { x: number; y: number } | null;
  /** Optional separated shadow offset for airborne ball (px scaled by height) */
  ballShadowOffset?: { x: number; y: number };
}

/**
 * Shared pure Canvas 2D renderer matching PitchCanvas.tsx's locked CN turf,
 * goalposts, team jersey colors, ball oval & shadow, and telestrator arrows.
 * Used by Sequence Editor, Player Review Player, and Video Exporter.
 */
export function renderRugbyPitchFrame(
  ctx: CanvasRenderingContext2D,
  opts: RenderPitchOptions,
): void {
  const { width: fullW, height: fullH } = opts;
  const topOffset = opts.topOffsetPx ?? 0;
  const bottomOffset = opts.bottomOffsetPx ?? 0;
  const w = fullW;
  const h = fullH - topOffset - bottomOffset;

  ctx.save();
  ctx.fillStyle = COLORS.BLACK_DEEP;
  ctx.fillRect(0, 0, fullW, fullH);

  ctx.translate(0, topOffset);

  // 1. Surround Turf
  ctx.fillStyle = COLORS.TURF_SURROUND;
  ctx.fillRect(0, 0, w, h);

  // 2. Mowed Vertical Turf Stripes
  const leftX = PITCH_BOUNDS.DEAD_BALL_LEFT * w;
  const rightX = PITCH_BOUNDS.DEAD_BALL_RIGHT * w;
  const topY = PITCH_BOUNDS.TOUCH_TOP * h;
  const bottomY = PITCH_BOUNDS.TOUCH_BOTTOM * h;
  const fieldH = bottomY - topY;
  const tryLeftX = PITCH_BOUNDS.TRY_LEFT * w;
  const tryRightX = PITCH_BOUNDS.TRY_RIGHT * w;
  const stripeW = (tryRightX - tryLeftX) / 10;

  ctx.fillStyle = COLORS.TURF_STRIPE_DARK;
  ctx.fillRect(leftX, topY, tryLeftX - leftX, fieldH);

  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = i % 2 === 0 ? COLORS.TURF_STRIPE_LIGHT : COLORS.TURF_STRIPE_DARK;
    ctx.fillRect(tryLeftX + i * stripeW, topY, stripeW + 0.5, fieldH);
  }

  ctx.fillStyle = COLORS.TURF_STRIPE_LIGHT;
  ctx.fillRect(tryRightX, topY, rightX - tryRightX, fieldH);

  // 3. Markings
  const lineAlpha = 'rgba(255, 255, 255, 0.88)';
  const dashedAlpha = 'rgba(255, 255, 255, 0.56)';
  ctx.strokeStyle = lineAlpha;
  ctx.lineWidth = Math.max(1.2, w * 0.0016);
  ctx.setLineDash([]);
  ctx.strokeRect(leftX, topY, rightX - leftX, fieldH);

  for (const vx of [
    PITCH_BOUNDS.TRY_LEFT,
    PITCH_BOUNDS.TWENTY_TWO_LEFT,
    PITCH_BOUNDS.HALFWAY,
    PITCH_BOUNDS.TWENTY_TWO_RIGHT,
    PITCH_BOUNDS.TRY_RIGHT,
  ]) {
    ctx.beginPath();
    ctx.moveTo(vx * w, topY);
    ctx.lineTo(vx * w, bottomY);
    ctx.stroke();
  }

  ctx.fillStyle = lineAlpha;
  ctx.beginPath();
  ctx.arc(PITCH_BOUNDS.HALFWAY * w, 0.5 * h, Math.max(2.2, w * 0.003), 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = dashedAlpha;
  ctx.lineWidth = Math.max(1, w * 0.0012);
  ctx.setLineDash([Math.max(4, w * 0.006), Math.max(4, w * 0.006)]);
  for (const vx of [
    PITCH_BOUNDS.FIVE_M_LEFT,
    PITCH_BOUNDS.TEN_M_LEFT,
    PITCH_BOUNDS.TEN_M_RIGHT,
    PITCH_BOUNDS.FIVE_M_RIGHT,
  ]) {
    ctx.beginPath();
    ctx.moveTo(vx * w, topY);
    ctx.lineTo(vx * w, bottomY);
    ctx.stroke();
  }
  for (const hy of [
    PITCH_BOUNDS.TRAM_TOP_5,
    PITCH_BOUNDS.TRAM_TOP_15,
    PITCH_BOUNDS.TRAM_BOTTOM_15,
    PITCH_BOUNDS.TRAM_BOTTOM_5,
  ]) {
    ctx.beginPath();
    ctx.moveTo(tryLeftX, hy * h);
    ctx.lineTo(tryRightX, hy * h);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  if (!opts.compact) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.font = `700 ${Math.max(9, Math.round(w * 0.0088))}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const marks: Array<[number, string]> = [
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
    for (const [lx, text] of marks) {
      ctx.fillText(text, lx * w, topY - Math.max(3, h * 0.007));
    }
  } else if (w >= 240) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
    ctx.font = `700 ${Math.max(7.5, Math.round(w * 0.019))}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const shortMarks: Array<[number, string]> = [
      [PITCH_BOUNDS.TRY_LEFT, 'TRY'],
      [PITCH_BOUNDS.TWENTY_TWO_LEFT, '22'],
      [PITCH_BOUNDS.HALFWAY, '50'],
      [PITCH_BOUNDS.TWENTY_TWO_RIGHT, '22'],
      [PITCH_BOUNDS.TRY_RIGHT, 'TRY'],
    ];
    for (const [lx, text] of shortMarks) {
      ctx.fillText(text, lx * w, topY - Math.max(2, h * 0.007));
    }
  }

  // 4. Goalposts
  const drawPost = (gxNorm: number, outDir: number) => {
    const gx = gxNorm * w;
    const gy1 = PITCH_BOUNDS.GOALPOST_TOP_Y * h;
    const gy2 = PITCH_BOUNDS.GOALPOST_BOTTOM_Y * h;
    const r = Math.max(3, w * 0.004);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(2, w * 0.0022);
    ctx.beginPath();
    ctx.moveTo(gx, gy1);
    ctx.lineTo(gx, gy2);
    ctx.moveTo(gx, gy1);
    ctx.lineTo(gx + outDir * Math.max(5, w * 0.007), gy1);
    ctx.moveTo(gx, gy2);
    ctx.lineTo(gx + outDir * Math.max(5, w * 0.007), gy2);
    ctx.stroke();

    for (const gy of [gy1, gy2]) {
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = COLORS.BLACK_DEEP;
      ctx.lineWidth = Math.max(1.2, w * 0.0014);
      ctx.beginPath();
      ctx.arc(gx, gy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  };
  drawPost(PITCH_BOUNDS.TRY_LEFT, -1);
  drawPost(PITCH_BOUNDS.TRY_RIGHT, 1);

  // 5. Drawings
  if (opts.drawings) {
    for (const d of opts.drawings) {
      if (d.kind === 'arrow') {
        const px1 = d.x1 * w;
        const py1 = d.y1 * h;
        const px2 = d.x2 * w;
        const py2 = d.y2 * h;
        const dx = px2 - px1;
        const dy = py2 - py1;
        if (Math.hypot(dx, dy) < 4) continue;
        const angle = Math.atan2(dy, dx);
        const headLen = Math.max(9, w * 0.013);
        ctx.save();
        ctx.strokeStyle = d.color;
        ctx.fillStyle = d.color;
        ctx.lineWidth = Math.max(2.2, w * 0.003);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(px1, py1);
        ctx.lineTo(px2 - Math.cos(angle) * headLen * 0.55, py2 - Math.sin(angle) * headLen * 0.55);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(px2, py2);
        ctx.lineTo(px2 - headLen * Math.cos(angle - Math.PI / 6), py2 - headLen * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(px2 - headLen * Math.cos(angle + Math.PI / 6), py2 - headLen * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else if (d.points.length >= 2) {
        ctx.save();
        ctx.strokeStyle = d.color;
        ctx.lineWidth = Math.max(2.2, w * 0.003);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(d.points[0].x * w, d.points[0].y * h);
        for (let i = 1; i < d.points.length; i++) {
          ctx.lineTo(d.points[i].x * w, d.points[i].y * h);
        }
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // 5b. Dashed Ball Transfer Arc Preview (in Editor)
  if (opts.transferPreview && opts.transferPreview.kind !== 'none') {
    const tp = opts.transferPreview;
    const x1 = tp.fromX * w;
    const y1 = tp.fromY * h;
    const x2 = tp.toX * w;
    const y2 = tp.toY * h;
    const dist = Math.hypot(x2 - x1, y2 - y1);
    if (dist > 6) {
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2 - Math.min(48, dist * 0.24);
      ctx.save();
      ctx.strokeStyle = tp.kind === 'kick' ? '#62A9F1' : '#FACC15';
      ctx.lineWidth = Math.max(2, w * 0.0026);
      ctx.setLineDash([Math.max(5, w * 0.006), Math.max(4, w * 0.005)]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(mx, my, x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Small arrow head pointing into receiver
      const angle = Math.atan2(y2 - my, x2 - mx);
      const headLen = Math.max(8, w * 0.011);
      ctx.fillStyle = tp.kind === 'kick' ? '#62A9F1' : '#FACC15';
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  // 5c. Subtle live gainline indicator (15v15 spatial engine)
  if (typeof opts.gainlineX === 'number') {
    const gx = opts.gainlineX * w;
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = Math.max(1.2, w * 0.0014);
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(gx, topY);
    ctx.lineTo(gx, bottomY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // 5d. Active Ruck Ring (subtle tactical marker on ground)
  if (opts.activeRuck) {
    const rx0 = opts.activeRuck.x * w;
    const ry0 = opts.activeRuck.y * h;
    ctx.save();
    ctx.beginPath();
    ctx.arc(rx0, ry0, Math.max(18, w * 0.022), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(250, 204, 21, 0.14)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.65)';
    ctx.lineWidth = Math.max(1.5, w * 0.0018);
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // 5d. Fading Running-Line Trails (toggleable drone-cam view)
  if (opts.playerMeta) {
    for (const p of opts.players) {
      const meta = opts.playerMeta[p.id];
      if (!meta?.trail || meta.trail.length < 2) continue;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 1; i < meta.trail.length; i++) {
        const prev = meta.trail[i - 1];
        const curr = meta.trail[i];
        ctx.strokeStyle = meta.isSpotlight
          ? `rgba(250, 204, 21, ${curr.alpha})`
          : meta.isDecoy
            ? `rgba(249, 115, 22, ${curr.alpha})`
            : `rgba(98, 169, 241, ${curr.alpha})`;
        ctx.lineWidth = meta.isSpotlight ? Math.max(2.6, w * 0.0032) : Math.max(1.8, w * 0.0022);
        ctx.beginPath();
        ctx.moveTo(prev.x * w, prev.y * h);
        ctx.lineTo(curr.x * w, curr.y * h);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // 5e. Player Mode Full Running Curve
  if (opts.spotlightCurve && opts.spotlightCurve.length >= 2) {
    ctx.save();
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.72)';
    ctx.lineWidth = Math.max(2.2, w * 0.0026);
    ctx.setLineDash([Math.max(5, w * 0.006), Math.max(4, w * 0.004)]);
    ctx.beginPath();
    ctx.moveTo(opts.spotlightCurve[0].x * w, opts.spotlightCurve[0].y * h);
    for (let i = 1; i < opts.spotlightCurve.length; i++) {
      ctx.lineTo(opts.spotlightCurve[i].x * w, opts.spotlightCurve[i].y * h);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // 6. Player Jersey Tokens
  const tokenR = Math.max(7, Math.min(20, w * 0.0145));

  // Optional toggleable defender markers (full 15v15 red tactical tokens)
  if (opts.defenders && opts.defenders.length > 0) {
    const isDimmed = Boolean(opts.playerMeta && Object.values(opts.playerMeta).some((m) => m.isSpotlight));
    for (const def of opts.defenders) {
      if (def.trail && def.trail.length >= 2) {
        ctx.save();
        if (isDimmed) ctx.globalAlpha = 0.25;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = 1; i < def.trail.length; i++) {
          const prev = def.trail[i - 1];
          const curr = def.trail[i];
          ctx.strokeStyle = `rgba(239, 68, 68, ${curr.alpha})`;
          ctx.lineWidth = Math.max(1.4, w * 0.0016);
          ctx.beginPath();
          ctx.moveTo(prev.x * w, prev.y * h);
          ctx.lineTo(curr.x * w, curr.y * h);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    for (const def of opts.defenders) {
      const dx = def.x * w;
      const dy = def.y * h;
      const isBlitz = def.role === 'DEF_BLITZ_EDGE';
      const isJackal = def.role === 'DEF_RUCK_CONTEST';
      const isGuard = def.role === 'DEF_PILLAR' || def.role === 'DEF_POST';
      const isPendulumDeep = def.role === 'DEF_PENDULUM_DEEP';

      ctx.save();
      if (isDimmed) ctx.globalAlpha = 0.42;

      // Hesitation/bite indicator during 0.25s decoy window
      if (def.isHesitating) {
        ctx.beginPath();
        ctx.arc(dx, dy, tokenR * 1.48, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(249, 115, 22, 0.28)';
        ctx.fill();
        ctx.strokeStyle = '#F97316';
        ctx.lineWidth = Math.max(2, tokenR * 0.16);
        ctx.stroke();
      } else if (isJackal) {
        ctx.beginPath();
        ctx.arc(dx, dy, tokenR * 1.24, 0, Math.PI * 2);
        ctx.strokeStyle = '#FACC15';
        ctx.lineWidth = Math.max(1.6, tokenR * 0.14);
        ctx.stroke();
      } else if (isPendulumDeep) {
        ctx.beginPath();
        ctx.arc(dx, dy, tokenR * 1.24, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
        ctx.lineWidth = Math.max(1.2, tokenR * 0.1);
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Directional shoulder chevron facing attack
      if (typeof def.headingRad === 'number') {
        ctx.save();
        ctx.translate(dx, dy);
        ctx.rotate(def.headingRad);
        ctx.beginPath();
        ctx.moveTo(tokenR * 1.24, 0);
        ctx.lineTo(tokenR * 0.72, -tokenR * 0.44);
        ctx.lineTo(tokenR * 0.72, tokenR * 0.44);
        ctx.closePath();
        ctx.fillStyle =
          def.isHesitating || isBlitz ? '#F97316' : 'rgba(239, 68, 68, 0.9)';
        ctx.fill();
        ctx.restore();
      }

      ctx.beginPath();
      ctx.arc(dx, dy, tokenR * 0.92, 0, Math.PI * 2);
      ctx.fillStyle = def.isLocked ? '#991B1B' : COLORS.AWAY_JERSEY;
      ctx.fill();
      ctx.lineWidth = Math.max(1.3, tokenR * 0.12);
      ctx.strokeStyle = isGuard ? '#FFFFFF' : isBlitz ? '#F97316' : '#7F1D1D';
      ctx.stroke();

      ctx.fillStyle = COLORS.AWAY_NUMBER;
      ctx.font = `700 ${Math.round(tokenR * 0.8)}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const label = def.role === 'pillar' ? 'P' : def.role === 'backfield' ? 'F' : String(def.jersey);
      ctx.fillText(label, dx, dy + 0.5);
      ctx.restore();
    }
  }

  for (const p of opts.players) {
    const cx = p.x * w;
    const cy = p.y * h;
    const meta = opts.playerMeta?.[p.id];
    const isCarrier = opts.ball.carrierId === p.id;
    const isHighlight = opts.highlightPlayerId === p.id || meta?.isSpotlight;
    const isPendingLink = opts.pendingLinkFromId === p.id;

    if (isPendingLink) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, tokenR * 1.52, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(250, 204, 21, 0.34)';
      ctx.fill();
      ctx.lineWidth = Math.max(2.2, tokenR * 0.22);
      ctx.strokeStyle = COLORS.GOLD;
      ctx.stroke();
      ctx.restore();
    } else if (isCarrier) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, tokenR * 1.44, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(250, 204, 21, 0.26)';
      ctx.fill();
      ctx.lineWidth = Math.max(2, tokenR * 0.18);
      ctx.strokeStyle = COLORS.GOLD;
      ctx.stroke();
      ctx.restore();
    }

    if (isHighlight) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, tokenR * 1.32, 0, Math.PI * 2);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(2.2, tokenR * 0.2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    if (meta?.isDimmed) ctx.globalAlpha = 0.36;

    // Subtle directional shoulder bar / chevron rotating smoothly to headingRad
    if (typeof meta?.headingRad === 'number') {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(meta.headingRad);
      ctx.beginPath();
      ctx.moveTo(tokenR * 1.32, 0);
      ctx.lineTo(tokenR * 0.8, -tokenR * 0.46);
      ctx.lineTo(tokenR * 0.8, tokenR * 0.46);
      ctx.closePath();
      ctx.fillStyle = meta.isSpotlight
        ? COLORS.GOLD
        : meta.isDecoy
          ? '#F97316'
          : 'rgba(255, 255, 255, 0.92)';
      ctx.fill();
      ctx.restore();
    }

    ctx.beginPath();
    ctx.arc(cx, cy + tokenR * 0.12, tokenR, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(6, 18, 41, 0.42)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, tokenR, 0, Math.PI * 2);
    ctx.fillStyle = p.team === 'home' ? COLORS.HOME_JERSEY : COLORS.AWAY_JERSEY;
    ctx.fill();
    ctx.lineWidth = Math.max(1.4, tokenR * 0.12);
    ctx.strokeStyle = meta?.isSpotlight
      ? COLORS.GOLD
      : meta?.isDecoy
        ? '#F97316'
        : p.team === 'home'
          ? COLORS.BLACK_DEEP
          : '#7F1D1D';
    ctx.stroke();

    ctx.fillStyle = p.team === 'home' ? COLORS.HOME_NUMBER : COLORS.AWAY_NUMBER;
    ctx.font = `700 ${Math.round(tokenR * 0.96)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(p.jersey), cx, cy + 0.5);

    if (meta?.isSpotlight && meta.roleLabel) {
      const tagY = cy + tokenR + Math.max(8, tokenR * 0.62);
      ctx.font = `700 ${Math.max(8, Math.round(tokenR * 0.56))}px "JetBrains Mono", monospace`;
      ctx.fillStyle = '#0D0D0D';
      const tw = ctx.measureText(meta.roleLabel).width + 8;
      const th = Math.max(12, Math.round(tokenR * 0.82));
      ctx.fillRect(cx - tw / 2, tagY - th / 2, tw, th);
      ctx.fillStyle = COLORS.GOLD;
      ctx.fillText(meta.roleLabel, cx, tagY + 0.5);
    }
    ctx.restore();
  }

  // 7. Rugby Ball with Airborne Shadow & Height
  const bx = opts.ball.x * w;
  const by = opts.ball.y * h;
  const ballZ = Math.max(0, opts.ball.z);

  if (ballZ > 0.02) {
    const shOffX = opts.ballShadowOffset?.x ?? ballZ * tokenR * 0.42;
    const shOffY = opts.ballShadowOffset?.y ?? tokenR * 0.2 + ballZ * tokenR * 0.72;
    ctx.save();
    ctx.translate(bx + shOffX, by + shOffY);
    ctx.rotate(-0.35);
    ctx.scale(1, 0.58);
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(4, tokenR * 0.62 * (1 - ballZ * 0.28)), 0, Math.PI * 2);
    ctx.fillStyle = `rgba(6, 18, 41, ${Math.max(0.18, 0.44 - ballZ * 0.18)})`;
    ctx.fill();
    ctx.restore();
  }

  const liftPx = ballZ * tokenR * 2.1;
  const scaleBoost = 1 + ballZ * 0.48;
  const rx = Math.max(6, tokenR * 0.62) * scaleBoost;
  const ry = rx * 0.62;

  ctx.save();
  ctx.translate(bx, by - liftPx);
  ctx.rotate(-0.42);
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = Math.max(1.6, rx * 0.2);
  ctx.strokeStyle = COLORS.BLACK_DEEP;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-rx * 0.45, 0);
  ctx.lineTo(rx * 0.45, 0);
  ctx.lineWidth = Math.max(1, rx * 0.11);
  ctx.stroke();
  ctx.restore();

  ctx.restore();

  // Optional Video Export Header / Footer Bars
  if (topOffset > 0 && opts.bannerTitle) {
    ctx.fillStyle = COLORS.BLACK_CARD;
    ctx.fillRect(0, 0, fullW, topOffset);
    ctx.fillStyle = COLORS.BLACK_BORDER;
    ctx.fillRect(0, topOffset - 1, fullW, 1);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 ${Math.round(topOffset * 0.42)}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.bannerTitle, 24, topOffset / 2);

    ctx.fillStyle = COLORS.LOGO_BLUE;
    ctx.font = `600 ${Math.round(topOffset * 0.28)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'right';
    ctx.fillText('PITCH TACTICS', fullW - 24, topOffset / 2);
  }

  if (bottomOffset > 0 && opts.bannerSubtitle) {
    const by0 = fullH - bottomOffset;
    ctx.fillStyle = COLORS.BLACK_CARD;
    ctx.fillRect(0, by0, fullW, bottomOffset);
    ctx.fillStyle = COLORS.BLACK_BORDER;
    ctx.fillRect(0, by0, fullW, 1);

    ctx.fillStyle = '#E4E4E7';
    ctx.font = `600 ${Math.round(bottomOffset * 0.34)}px "DM Sans", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.bannerSubtitle, fullW / 2, by0 + bottomOffset / 2);
  }
}
