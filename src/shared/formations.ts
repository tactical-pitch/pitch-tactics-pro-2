import {
  type FieldZone,
  type FormationType,
  type LineoutSize,
  type PitchPlayer,
  type RoomConfig,
  type TeamSide,
  PITCH_BOUNDS,
} from './types';

export const ZONE_X: Record<FieldZone, number> = {
  own5: PITCH_BOUNDS.FIVE_M_LEFT, // 0.14
  own22: PITCH_BOUNDS.TWENTY_TWO_LEFT, // 0.276
  own10: PITCH_BOUNDS.TEN_M_LEFT, // 0.42
  halfway: PITCH_BOUNDS.HALFWAY, // 0.50
  opp10: PITCH_BOUNDS.TEN_M_RIGHT, // 0.58
  opp22: PITCH_BOUNDS.TWENTY_TWO_RIGHT, // 0.724
  opp5: PITCH_BOUNDS.FIVE_M_RIGHT, // 0.86
};

export const LINEOUT_NUMBERS: Record<LineoutSize, number[]> = {
  3: [1, 4, 5],
  4: [1, 4, 5, 3],
  5: [1, 4, 5, 7, 3],
  6: [1, 4, 5, 7, 8, 3],
  7: [1, 4, 5, 7, 6, 8, 3],
};

function clampX(x: number): number {
  return Math.max(0.06, Math.min(0.94, x));
}

function clampY(y: number): number {
  return Math.max(0.055, Math.min(0.945, y));
}

function buildTeamFormation(
  team: TeamSide,
  zoneX: number,
  formation: FormationType,
  lineoutSize: LineoutSize,
  playersPerTeam: number,
  customLineoutNumbers?: number[],
): Map<number, { x: number; y: number }> {
  // Dir = +1 for Home (attacking Left -> Right), -1 for Away (attacking Right -> Left)
  const dir = team === 'home' ? 1 : -1;
  // Helper: positive behindDist means behind the mark toward own try line
  const px = (behindDist: number, anchorX = zoneX) => clampX(anchorX - dir * behindDist);
  const coords = new Map<number, { x: number; y: number }>();

  if (formation === 'kickoff') {
    const base = 0.04;
    coords.set(1, { x: px(base + 0.015), y: 0.34 });
    coords.set(2, { x: px(base + 0.01), y: 0.50 });
    coords.set(3, { x: px(base + 0.015), y: 0.66 });
    coords.set(4, { x: px(base + 0.045), y: 0.42 });
    coords.set(5, { x: px(base + 0.045), y: 0.58 });
    coords.set(6, { x: px(base + 0.03), y: 0.23 });
    coords.set(7, { x: px(base + 0.03), y: 0.77 });
    coords.set(8, { x: px(base + 0.065), y: 0.50 });
    coords.set(9, { x: px(base + 0.085), y: 0.47 });
    coords.set(10, { x: px(base + 0.125), y: 0.54 });
    coords.set(11, { x: px(base + 0.10), y: 0.12 });
    coords.set(12, { x: px(base + 0.15), y: 0.65 });
    coords.set(13, { x: px(base + 0.175), y: 0.77 });
    coords.set(14, { x: px(base + 0.10), y: 0.88 });
    coords.set(15, { x: px(base + 0.22), y: 0.50 });
  } else if (formation === 'dropout_22' || formation === 'dropout_goalline') {
    const kickLineX =
      formation === 'dropout_22' ? PITCH_BOUNDS.TWENTY_TWO_LEFT : PITCH_BOUNDS.TRY_LEFT;

    if (team === 'home') {
      // Kicking team aligned along the 22m or Goal line ready to drop out
      coords.set(10, { x: clampX(kickLineX), y: 0.50 }); // Drop-kicker
      coords.set(1, { x: px(0.01, kickLineX), y: 0.36 });
      coords.set(2, { x: px(0.01, kickLineX), y: 0.44 });
      coords.set(3, { x: px(0.01, kickLineX), y: 0.56 });
      coords.set(4, { x: px(0.01, kickLineX), y: 0.30 });
      coords.set(5, { x: px(0.01, kickLineX), y: 0.64 });
      coords.set(6, { x: px(0.012, kickLineX), y: 0.22 });
      coords.set(7, { x: px(0.012, kickLineX), y: 0.74 });
      coords.set(8, { x: px(0.02, kickLineX), y: 0.48 });
      coords.set(9, { x: px(0.03, kickLineX), y: 0.42 });
      coords.set(11, { x: px(0.01, kickLineX), y: 0.12 });
      coords.set(12, { x: px(0.025, kickLineX), y: 0.60 });
      coords.set(13, { x: px(0.025, kickLineX), y: 0.78 });
      coords.set(14, { x: px(0.01, kickLineX), y: 0.88 });
      coords.set(15, { x: px(0.055, kickLineX), y: 0.50 });
    } else {
      // Receiving team staggered 15m-30m downfield to catch dropout
      const receiveBase = formation === 'dropout_22' ? 0.52 : 0.32;
      coords.set(1, { x: clampX(receiveBase), y: 0.34 });
      coords.set(2, { x: clampX(receiveBase), y: 0.48 });
      coords.set(3, { x: clampX(receiveBase), y: 0.64 });
      coords.set(4, { x: clampX(receiveBase + 0.03), y: 0.40 });
      coords.set(5, { x: clampX(receiveBase + 0.03), y: 0.56 });
      coords.set(6, { x: clampX(receiveBase + 0.02), y: 0.22 });
      coords.set(7, { x: clampX(receiveBase + 0.02), y: 0.78 });
      coords.set(8, { x: clampX(receiveBase + 0.06), y: 0.50 });
      coords.set(9, { x: clampX(receiveBase + 0.09), y: 0.45 });
      coords.set(10, { x: clampX(receiveBase + 0.12), y: 0.56 });
      coords.set(11, { x: clampX(receiveBase + 0.13), y: 0.14 });
      coords.set(12, { x: clampX(receiveBase + 0.14), y: 0.36 });
      coords.set(13, { x: clampX(receiveBase + 0.14), y: 0.68 });
      coords.set(14, { x: clampX(receiveBase + 0.13), y: 0.86 });
      coords.set(15, { x: clampX(receiveBase + 0.22), y: 0.50 });
    }
  } else if (
    formation === 'scrum_center' ||
    formation === 'scrum_left' ||
    formation === 'scrum_right'
  ) {
    const scrumY =
      formation === 'scrum_center'
        ? 0.50
        : formation === 'scrum_left'
          ? PITCH_BOUNDS.TRAM_TOP_15 // 0.26
          : PITCH_BOUNDS.TRAM_BOTTOM_15; // 0.74

    // Tight 3-4-1 pack
    coords.set(1, { x: px(0.018), y: clampY(scrumY - 0.032) });
    coords.set(2, { x: px(0.016), y: clampY(scrumY) });
    coords.set(3, { x: px(0.018), y: clampY(scrumY + 0.032) });
    coords.set(4, { x: px(0.042), y: clampY(scrumY - 0.018) });
    coords.set(5, { x: px(0.042), y: clampY(scrumY + 0.018) });
    coords.set(6, { x: px(0.048), y: clampY(scrumY - 0.052) });
    coords.set(7, { x: px(0.048), y: clampY(scrumY + 0.052) });
    coords.set(8, { x: px(0.068), y: clampY(scrumY) });

    // Scrum-half behind pack
    coords.set(9, { x: px(0.088), y: clampY(scrumY) });

    const openSign = formation === 'scrum_left' ? 1 : formation === 'scrum_right' ? -1 : 1;
    const blindWingY = formation === 'scrum_left' ? 0.10 : formation === 'scrum_right' ? 0.90 : 0.12;
    const openWingY = formation === 'scrum_left' ? 0.88 : formation === 'scrum_right' ? 0.12 : 0.88;

    coords.set(10, { x: px(0.115), y: clampY(scrumY + openSign * 0.14) });
    coords.set(12, { x: px(0.135), y: clampY(scrumY + openSign * 0.25) });
    coords.set(13, { x: px(0.155), y: clampY(scrumY + openSign * 0.36) });
    coords.set(11, { x: px(0.13), y: blindWingY });
    coords.set(14, { x: px(0.16), y: openWingY });
    coords.set(15, { x: px(0.21), y: 0.50 });
  } else if (
    formation === 'open_play_left' ||
    formation === 'open_play_center' ||
    formation === 'open_play_right'
  ) {
    // Open Play attacking shape anchored at the breakdown/ruck point
    const ruckY =
      formation === 'open_play_left'
        ? PITCH_BOUNDS.TRAM_TOP_15 // 0.26
        : formation === 'open_play_right'
          ? PITCH_BOUNDS.TRAM_BOTTOM_15 // 0.74
          : 0.50;
    const openSign = formation === 'open_play_right' ? -1 : 1;
    const blindSign = -openSign;

    // Breakdown pod (3 forwards) & #9 at base
    coords.set(1, { x: px(0.01), y: clampY(ruckY - 0.025) });
    coords.set(4, { x: px(0.012), y: clampY(ruckY + 0.02) });
    coords.set(6, { x: px(0.025), y: clampY(ruckY) });
    coords.set(9, { x: px(0.042), y: clampY(ruckY) });

    // Forwards pod ready around the corner on openside
    coords.set(3, { x: px(0.055), y: clampY(ruckY + openSign * 0.12) });
    coords.set(5, { x: px(0.06), y: clampY(ruckY + openSign * 0.175) });
    coords.set(8, { x: px(0.065), y: clampY(ruckY + openSign * 0.23) });

    // Blindside forward / hooker
    coords.set(2, { x: px(0.05), y: clampY(ruckY + blindSign * 0.12) });
    coords.set(7, { x: px(0.058), y: clampY(ruckY + blindSign * 0.18) });

    // Backline aligned flat/deep to the openside + blind wing + fullback
    coords.set(10, { x: px(0.088), y: clampY(ruckY + openSign * 0.16) });
    coords.set(12, { x: px(0.11), y: clampY(ruckY + openSign * 0.28) });
    coords.set(13, { x: px(0.132), y: clampY(ruckY + openSign * 0.40) });
    coords.set(11, { x: px(0.115), y: clampY(formation === 'open_play_right' ? 0.89 : 0.11) });
    coords.set(14, { x: px(0.145), y: clampY(formation === 'open_play_right' ? 0.11 : 0.89) });
    coords.set(15, { x: px(0.18), y: 0.50 });
  } else {
    // Lineout (left = top touchline Y=0.055; right = bottom touchline Y=0.945)
    const isTop = formation === 'lineout_left';
    const touchY = isTop ? 0.055 : 0.945;
    const inward = isTop ? 1 : -1;

    const validForwards = new Set([1, 3, 4, 5, 6, 7, 8]);
    const sanitizedCustom = customLineoutNumbers
      ? Array.from(new Set(customLineoutNumbers.filter((n) => validForwards.has(n)))).slice(
          0,
          lineoutSize,
        )
      : [];
    const inLineout =
      sanitizedCustom.length > 0 ? sanitizedCustom : LINEOUT_NUMBERS[lineoutSize];
    const lineStart = isTop ? 0.125 : 0.875;
    const lineEnd = isTop ? 0.255 : 0.745;

    // Hooker (#2) throws in at touchline
    coords.set(2, { x: clampX(zoneX), y: touchY });

    // Lineout jumpers
    inLineout.forEach((jerseyNum, idx) => {
      const t = inLineout.length === 1 ? 0.5 : idx / (inLineout.length - 1);
      const y = lineStart + t * (lineEnd - lineStart);
      coords.set(jerseyNum, { x: px(0.014), y });
    });

    // Scrum-half (#9) at midpoint receiver spot
    coords.set(9, {
      x: px(0.032),
      y: clampY((lineStart + lineEnd) / 2 + inward * 0.055),
    });

    // Remaining forwards stand 10m+ back in midfield/openside pods
    const allForwards = [1, 3, 4, 5, 6, 7, 8];
    const remainingForwards = allForwards.filter((j) => !inLineout.includes(j));
    remainingForwards.forEach((jerseyNum, idx) => {
      const podY = isTop ? 0.42 + idx * 0.075 : 0.58 - idx * 0.075;
      coords.set(jerseyNum, { x: px(0.092), y: clampY(podY) });
    });

    // Backs aligned across midfield & wings (10m+ behind line of touch)
    coords.set(10, { x: px(0.095), y: clampY(isTop ? 0.37 : 0.63) });
    coords.set(12, { x: px(0.115), y: clampY(isTop ? 0.52 : 0.48) });
    coords.set(13, { x: px(0.135), y: clampY(isTop ? 0.67 : 0.33) });
    coords.set(11, { x: px(0.125), y: clampY(isTop ? 0.82 : 0.18) });
    coords.set(14, { x: px(0.145), y: clampY(isTop ? 0.90 : 0.10) });
    coords.set(15, { x: px(0.19), y: 0.50 });
  }

  // Keep only 1..playersPerTeam
  const filtered = new Map<number, { x: number; y: number }>();
  for (let j = 1; j <= playersPerTeam; j++) {
    const pos = coords.get(j) ?? { x: px(0.05), y: 0.50 };
    filtered.set(j, { x: clampX(pos.x), y: clampY(pos.y) });
  }
  return filtered;
}

export function generateFormationPositions(
  config: RoomConfig,
  existingPlayers?: PitchPlayer[],
): { players: PitchPlayer[]; ballX: number; ballY: number; ballCarrierId: string | null } {
  const zoneX = ZONE_X[config.zone];
  const existingMap = new Map<string, PitchPlayer>();
  if (existingPlayers) {
    for (const p of existingPlayers) {
      existingMap.set(p.id, p);
    }
  }

  const players: PitchPlayer[] = [];
  const teams: TeamSide[] = config.twoTeams ? ['home', 'away'] : ['home'];

  for (const team of teams) {
    const map = buildTeamFormation(
      team,
      zoneX,
      config.formation,
      config.lineoutSize,
      config.playersPerTeam,
      config.customLineoutNumbers,
    );

    for (let jersey = 1; jersey <= config.playersPerTeam; jersey++) {
      const id = `${team}-${jersey}`;
      const pos = map.get(jersey)!;
      const prev = existingMap.get(id);
      players.push({
        id,
        team,
        jersey,
        x: pos.x,
        y: pos.y,
        vx: 0,
        vy: 0,
        controlledByClientId: prev?.controlledByClientId ?? null,
        controllerName: prev?.controllerName ?? null,
      });
    }
  }

  let ballX = zoneX;
  let ballY = 0.50;
  let ballCarrierId: string | null = null;

  if (
    config.formation === 'scrum_left' ||
    config.formation === 'scrum_center' ||
    config.formation === 'scrum_right'
  ) {
    const scrumY =
      config.formation === 'scrum_center'
        ? 0.50
        : config.formation === 'scrum_left'
          ? PITCH_BOUNDS.TRAM_TOP_15
          : PITCH_BOUNDS.TRAM_BOTTOM_15;
    ballY = scrumY;
    if (config.playersPerTeam >= 9) {
      const scrumHalf = players.find((p) => p.id === 'home-9');
      if (scrumHalf) {
        ballCarrierId = 'home-9';
        ballX = clampX(scrumHalf.x + 0.015);
        ballY = clampY(scrumHalf.y + 0.007);
      }
    }
  } else if (config.formation === 'lineout_left') {
    ballY = 0.055;
    if (config.playersPerTeam >= 2) {
      ballCarrierId = 'home-2';
      ballX = clampX(zoneX + 0.012);
    }
  } else if (config.formation === 'lineout_right') {
    ballY = 0.945;
    if (config.playersPerTeam >= 2) {
      ballCarrierId = 'home-2';
      ballX = clampX(zoneX + 0.012);
    }
  } else if (config.formation === 'dropout_22') {
    ballX = PITCH_BOUNDS.TWENTY_TWO_LEFT;
    ballY = 0.50;
    if (config.playersPerTeam >= 10) {
      ballCarrierId = 'home-10';
      ballX = clampX(PITCH_BOUNDS.TWENTY_TWO_LEFT + 0.017);
    }
  } else if (config.formation === 'dropout_goalline') {
    ballX = PITCH_BOUNDS.TRY_LEFT;
    ballY = 0.50;
    if (config.playersPerTeam >= 10) {
      ballCarrierId = 'home-10';
      ballX = clampX(PITCH_BOUNDS.TRY_LEFT + 0.017);
    }
  } else if (config.formation === 'kickoff') {
    ballX = zoneX;
    ballY = 0.50;
  } else if (config.formation === 'open_play_left') {
    ballY = PITCH_BOUNDS.TRAM_TOP_15;
    if (config.playersPerTeam >= 9) {
      ballCarrierId = 'home-9';
      ballX = clampX(zoneX - 0.025);
    }
  } else if (config.formation === 'open_play_center') {
    ballY = 0.50;
    if (config.playersPerTeam >= 9) {
      ballCarrierId = 'home-9';
      ballX = clampX(zoneX - 0.025);
    }
  } else if (config.formation === 'open_play_right') {
    ballY = PITCH_BOUNDS.TRAM_BOTTOM_15;
    if (config.playersPerTeam >= 9) {
      ballCarrierId = 'home-9';
      ballX = clampX(zoneX - 0.025);
    }
  }

  return { players, ballX, ballY, ballCarrierId };
}
