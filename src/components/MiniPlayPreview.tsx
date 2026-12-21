import React from 'react';
import { COLORS, PITCH_BOUNDS, type TacticalPlay } from '../shared/types';

interface MiniPlayPreviewProps {
  play: TacticalPlay;
  className?: string;
}

export const MiniPlayPreview: React.FC<MiniPlayPreviewProps> = ({ play, className = '' }) => {
  const firstStep = play.steps[0];
  if (!firstStep) return null;

  // Gather arrows from all steps (light opacity for later steps) plus ball transfer arcs
  const transferArcs: Array<{
    key: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    kind: string;
  }> = [];

  for (let i = 1; i < play.steps.length; i++) {
    const prev = play.steps[i - 1];
    const curr = play.steps[i];
    const bt = curr.ballTransfer;
    if (!bt || bt.kind === 'none') continue;
    const fromP = bt.fromPlayerId ? prev.players.find((p) => p.id === bt.fromPlayerId) : null;
    const toP = bt.toPlayerId ? curr.players.find((p) => p.id === bt.toPlayerId) : null;
    const x1 = (fromP?.x ?? prev.ball.x) * 160;
    const y1 = (fromP?.y ?? prev.ball.y) * 90;
    const x2 = (toP?.x ?? curr.ball.x) * 160;
    const y2 = (toP?.y ?? curr.ball.y) * 90;
    if (Math.hypot(x2 - x1, y2 - y1) > 2) {
      transferArcs.push({
        key: `${curr.id}-tr`,
        x1,
        y1,
        x2,
        y2,
        kind: bt.kind,
      });
    }
  }

  return (
    <svg
      viewBox="0 0 160 90"
      className={`block w-full aspect-video rounded-lg overflow-hidden bg-[#0B3D20] border border-[#CBD5E1] ${className}`}
      aria-hidden="true"
    >
      {/* Turf stripes */}
      <rect x={0} y={0} width={160} height={90} fill={COLORS.TURF_SURROUND} />
      <rect
        x={PITCH_BOUNDS.DEAD_BALL_LEFT * 160}
        y={PITCH_BOUNDS.TOUCH_TOP * 90}
        width={(PITCH_BOUNDS.DEAD_BALL_RIGHT - PITCH_BOUNDS.DEAD_BALL_LEFT) * 160}
        height={(PITCH_BOUNDS.TOUCH_BOTTOM - PITCH_BOUNDS.TOUCH_TOP) * 90}
        fill={COLORS.TURF_STRIPE_DARK}
      />
      {[0, 2, 4, 6, 8].map((i) => {
        const tryL = PITCH_BOUNDS.TRY_LEFT * 160;
        const stripeW = ((PITCH_BOUNDS.TRY_RIGHT - PITCH_BOUNDS.TRY_LEFT) * 160) / 10;
        return (
          <rect
            key={i}
            x={tryL + i * stripeW}
            y={PITCH_BOUNDS.TOUCH_TOP * 90}
            width={stripeW}
            height={(PITCH_BOUNDS.TOUCH_BOTTOM - PITCH_BOUNDS.TOUCH_TOP) * 90}
            fill={COLORS.TURF_STRIPE_LIGHT}
          />
        );
      })}

      {/* Field lines */}
      <rect
        x={PITCH_BOUNDS.DEAD_BALL_LEFT * 160}
        y={PITCH_BOUNDS.TOUCH_TOP * 90}
        width={(PITCH_BOUNDS.DEAD_BALL_RIGHT - PITCH_BOUNDS.DEAD_BALL_LEFT) * 160}
        height={(PITCH_BOUNDS.TOUCH_BOTTOM - PITCH_BOUNDS.TOUCH_TOP) * 90}
        fill="none"
        stroke="rgba(255,255,255,0.6)"
        strokeWidth="0.8"
      />
      {[
        PITCH_BOUNDS.TRY_LEFT,
        PITCH_BOUNDS.TWENTY_TWO_LEFT,
        PITCH_BOUNDS.HALFWAY,
        PITCH_BOUNDS.TWENTY_TWO_RIGHT,
        PITCH_BOUNDS.TRY_RIGHT,
      ].map((vx) => (
        <line
          key={vx}
          x1={vx * 160}
          y1={PITCH_BOUNDS.TOUCH_TOP * 90}
          x2={vx * 160}
          y2={PITCH_BOUNDS.TOUCH_BOTTOM * 90}
          stroke="rgba(255,255,255,0.55)"
          strokeWidth="0.7"
        />
      ))}

      {/* Starting step drawings */}
      {firstStep.drawings.map((d) =>
        d.kind === 'arrow' ? (
          <line
            key={d.id}
            x1={d.x1 * 160}
            y1={d.y1 * 90}
            x2={d.x2 * 160}
            y2={d.y2 * 90}
            stroke={d.color}
            strokeWidth="1.4"
            strokeLinecap="round"
            opacity="0.85"
          />
        ) : (
          <polyline
            key={d.id}
            fill="none"
            points={d.points.map((pt) => `${pt.x * 160},${pt.y * 90}`).join(' ')}
            stroke={d.color}
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.85"
          />
        ),
      )}

      {/* Dashed ball transfer sequence arcs */}
      {transferArcs.map((arc) => {
        const mx = (arc.x1 + arc.x2) / 2;
        const my = (arc.y1 + arc.y2) / 2 - Math.min(10, Math.hypot(arc.x2 - arc.x1, arc.y2 - arc.y1) * 0.2);
        return (
          <path
            key={arc.key}
            d={`M ${arc.x1} ${arc.y1} Q ${mx} ${my} ${arc.x2} ${arc.y2}`}
            fill="none"
            stroke={arc.kind === 'kick' ? '#62A9F1' : '#FACC15'}
            strokeWidth="1.3"
            strokeDasharray="2.5 2"
            opacity="0.92"
          />
        );
      })}

      {/* Player tokens */}
      {firstStep.players.map((p) => (
        <circle
          key={p.id}
          cx={p.x * 160}
          cy={p.y * 90}
          r={firstStep.ball.carrierId === p.id ? 2.6 : 2.1}
          fill={p.team === 'home' ? COLORS.HOME_JERSEY : COLORS.AWAY_JERSEY}
          stroke={firstStep.ball.carrierId === p.id ? COLORS.GOLD : COLORS.BLACK_DEEP}
          strokeWidth={firstStep.ball.carrierId === p.id ? 0.9 : 0.4}
        />
      ))}

      {/* Starting ball spot */}
      <ellipse
        cx={firstStep.ball.x * 160}
        cy={firstStep.ball.y * 90}
        rx={2.1}
        ry={1.3}
        fill="#FFFFFF"
        stroke={COLORS.BLACK_DEEP}
        strokeWidth="0.6"
      />
    </svg>
  );
};
