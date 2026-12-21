import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { WebSocket } from 'ws';
import { RoomManager } from '../server/roomManager.ts';
import { COLORS, ROOM_PIN_CHARS, type ServerMessage } from '../src/shared/types.ts';

class MockWebSocket {
  readonly OPEN = 1;
  readyState = 1;
  sent: ServerMessage[] = [];

  send(raw: string): void {
    this.sent.push(JSON.parse(raw) as ServerMessage);
  }

  drain(): ServerMessage[] {
    const out = this.sent;
    this.sent = [];
    return out;
  }
}

function runLockChecks(): void {
  // 1. Visual Theme & Rugby Field Color Locks
  assert.equal(COLORS.BLACK_DEEP, '#0D0D0D', 'Primary black background locked');
  assert.equal(COLORS.BLACK_CARD, '#181818', 'CN card black locked');
  assert.equal(COLORS.LOGO_BLUE, '#62A9F1', 'CN logo light blue accent locked');
  assert.equal(COLORS.TURF_SURROUND, '#0B3D20', 'Green turf surround locked');
  assert.equal(COLORS.HOME_JERSEY, '#62A9F1', 'Home team light-blue jersey locked');
  assert.equal(COLORS.AWAY_JERSEY, '#EF4444', 'Away team red jersey locked');

  // 2. RoomManager Core Multiplayer, Role, Jersey, Voice & Pause Locks
  const manager = new RoomManager();
  const hostWs = new MockWebSocket();
  const coachWs = new MockWebSocket();
  const p1Ws = new MockWebSocket();
  const p2Ws = new MockWebSocket();

  try {
    // Host attaches and receives 6-char PIN
    manager.handleMessage('host-1', hostWs as unknown as WebSocket, {
      type: 'host:create_or_attach',
    });
    const hostMsgs = hostWs.drain();
    const attached = hostMsgs.find((m) => m.type === 'room:attached');
    assert.ok(attached && attached.type === 'room:attached', 'Host must attach to a room');
    const pin = attached.pin;
    assert.equal(pin.length, 6, 'Room PIN must be 6 characters');
    for (const ch of pin) {
      assert.ok(ROOM_PIN_CHARS.includes(ch), `PIN char ${ch} must be valid`);
    }

    // Wrong coach passcode must be rejected
    manager.handleMessage('coach-bad', coachWs as unknown as WebSocket, {
      type: 'member:join',
      pin,
      name: 'FakeCoach',
      role: 'coach',
      passcode: 'WRONG',
      team: null,
      jersey: null,
    });
    const badCoachErr = coachWs.drain().find((m) => m.type === 'room:error');
    assert.equal(badCoachErr?.code, 'INVALID_PASSCODE', 'Coach passcode protection locked');

    // Valid coach joins
    manager.handleMessage('coach-1', coachWs as unknown as WebSocket, {
      type: 'member:join',
      pin,
      name: 'Coach Neps',
      role: 'coach',
      passcode: process.env['COACH_PASSCODE'] || 'BOKKE2027',
      team: null,
      jersey: null,
    });
    const coachJoined = coachWs.drain().find((m) => m.type === 'room:attached');
    assert.equal(coachJoined?.role, 'coach', 'Valid coach join must succeed');

    // Player 1 joins Blue #10
    manager.handleMessage('p1', p1Ws as unknown as WebSocket, {
      type: 'member:join',
      pin,
      name: 'Sacha',
      role: 'player',
      team: 'home',
      jersey: 10,
    });
    const p1StateMsg = p1Ws.drain().find((m) => m.type === 'room:state');
    assert.ok(p1StateMsg && p1StateMsg.type === 'room:state');
    const p1Token = p1StateMsg.state.players.find((p) => p.id === 'home-10');
    assert.equal(p1Token?.controllerName, 'Sacha', 'Player jersey name must sync to state');

    // Duplicate jersey claim by Player 2 must be rejected
    manager.handleMessage('p2', p2Ws as unknown as WebSocket, {
      type: 'member:join',
      pin,
      name: 'Manie',
      role: 'player',
      team: 'home',
      jersey: 10,
    });
    const dupErr = p2Ws.drain().find((m) => m.type === 'room:error');
    assert.equal(dupErr?.code, 'JERSEY_TAKEN', 'Duplicate jersey protection locked');

    // Player 2 joins Red #10 cleanly
    manager.handleMessage('p2', p2Ws as unknown as WebSocket, {
      type: 'member:join',
      pin,
      name: 'Manie',
      role: 'player',
      team: 'away',
      jersey: 10,
    });
    const p2Msgs = p2Ws.drain();
    const p2StateMsg = p2Msgs.find((m) => m.type === 'room:state');
    assert.ok(p2StateMsg && p2StateMsg.type === 'room:state');
    assert.equal(
      p2StateMsg.state.players.find((p) => p.id === 'home-10')?.controllerName,
      'Sacha',
      'Players must receive teammate names on pitch state',
    );
    assert.equal(
      p2StateMsg.state.players.find((p) => p.id === 'away-10')?.controllerName,
      'Manie',
      'Players must receive opponent names on pitch state',
    );

    // Bidirectional Coach <-> Player voice relay
    manager.handleMessage('coach-1', coachWs as unknown as WebSocket, {
      type: 'member:audio_state',
      micOn: true,
      soundOn: true,
    });
    manager.handleMessage('p1', p1Ws as unknown as WebSocket, {
      type: 'member:audio_state',
      micOn: true,
      soundOn: true,
    });
    coachWs.drain();
    p1Ws.drain();

    manager.handleMessage('coach-1', coachWs as unknown as WebSocket, {
      type: 'member:voice_chunk',
      sampleRate: 16000,
      pcmBase64: 'AAAA',
    });
    manager.handleMessage('p1', p1Ws as unknown as WebSocket, {
      type: 'member:voice_chunk',
      sampleRate: 16000,
      pcmBase64: 'BBBB',
    });

    assert.ok(
      p1Ws.drain().some((m) => m.type === 'member:voice_chunk' && m.pcmBase64 === 'AAAA'),
      'Player must receive Coach voice chunks',
    );
    assert.ok(
      coachWs.drain().some((m) => m.type === 'member:voice_chunk' && m.pcmBase64 === 'BBBB'),
      'Coach must receive Player voice chunks',
    );

    // Pause locks player mic/movement while keeping Coach mic active, then restores on resume
    manager.handleMessage('coach-1', coachWs as unknown as WebSocket, {
      type: 'coach:set_paused',
      paused: true,
    });
    const pausedState = coachWs.drain().find((m) => m.type === 'room:state');
    assert.ok(pausedState && pausedState.type === 'room:state');
    assert.equal(pausedState.state.mode, 'PAUSED');
    assert.equal(
      pausedState.state.members.find((m) => m.clientId === 'coach-1')?.micOn,
      true,
      'Coach mic must remain active during PAUSED/muteAll',
    );
    assert.equal(
      pausedState.state.members.find((m) => m.clientId === 'p1')?.micOn,
      false,
      'Player mic must lock during PAUSED',
    );

    manager.handleMessage('coach-1', coachWs as unknown as WebSocket, {
      type: 'coach:set_paused',
      paused: false,
    });
    const resumedState = coachWs.drain().find((m) => m.type === 'room:state');
    assert.ok(resumedState && resumedState.type === 'room:state');
    assert.equal(resumedState.state.mode, 'LIVE');
    assert.equal(
      resumedState.state.members.find((m) => m.clientId === 'p1')?.micOn,
      true,
      'Player mic must restore after unpause',
    );

    // Tactical Play Load: player role MUST be rejected
    manager.handleMessage('p1', p1Ws as unknown as WebSocket, {
      type: 'coach:load_play',
      config: {
        twoTeams: true,
        playersPerTeam: 15,
        formation: 'lineout_left',
        zone: 'opp22',
        lineoutSize: 5,
      },
      players: [{ id: 'home-10', team: 'home', jersey: 10, x: 0.62, y: 0.45 }],
      ball: { x: 0.63, y: 0.45, carrierId: 'home-10' },
      drawings: [],
    });
    const playerLoadErr = p1Ws.drain().find((m) => m.type === 'room:error');
    assert.equal(playerLoadErr?.code, 'FORBIDDEN', 'Only coaches may load plays onto live pitch');

    // Tactical Play Load: coach updates players, ball, drawings, and preserves jersey claims
    manager.handleMessage('coach-1', coachWs as unknown as WebSocket, {
      type: 'coach:load_play',
      config: {
        twoTeams: true,
        playersPerTeam: 15,
        formation: 'lineout_left',
        zone: 'opp22',
        lineoutSize: 5,
      },
      players: [{ id: 'home-10', team: 'home', jersey: 10, x: 0.62, y: 0.45 }],
      ball: { x: 0.635, y: 0.457, carrierId: 'home-10' },
      drawings: [{ id: 'test-arr', kind: 'arrow', x1: 0.62, y1: 0.45, x2: 0.72, y2: 0.4, color: '#FACC15' }],
      sequenceFrames: [
        {
          players: [{ id: 'home-10', team: 'home', jersey: 10, x: 0.62, y: 0.45 }],
          ball: { x: 0.635, y: 0.457, z: 0, carrierId: 'home-10' },
          drawings: [],
        },
        {
          players: [{ id: 'home-10', team: 'home', jersey: 10, x: 0.68, y: 0.42 }],
          ball: { x: 0.695, y: 0.427, z: 0.2, carrierId: null },
          drawings: [],
        },
      ],
      autoPlay: true,
    });
    const loadedState = coachWs.drain().find((m) => m.type === 'room:state');
    assert.ok(loadedState && loadedState.type === 'room:state');
    assert.equal(loadedState.state.mode, 'REPLAY', 'autoPlay play load enters live sequence replay');
    assert.equal(loadedState.state.recordFrameCount, 2, 'Sequence frames loaded into buffer');
    assert.equal(
      loadedState.state.players.find((p) => p.id === 'home-10')?.controllerName,
      'Sacha',
      'Loading a tactical play must preserve connected player jersey names',
    );

    // Coach creating a room with invalid custom PIN must fail with INVALID_PIN
    const badCustomWs = new MockWebSocket();
    manager.handleMessage('coach-bad-pin', badCustomWs as unknown as WebSocket, {
      type: 'member:join',
      pin: 'ABC',
      createRoom: true,
      name: 'Coach',
      role: 'coach',
      passcode: process.env.COACH_PASSCODE || 'BOKKE2027',
      team: null,
      jersey: null,
    });
    const badPinErr = badCustomWs.drain().find((m) => m.type === 'room:error');
    assert.equal(badPinErr?.code, 'INVALID_PIN', 'Malformed custom PIN must be rejected');

    // Coach creating a room with valid 6-char custom PIN must create that exact PIN
    const customWs = new MockWebSocket();
    manager.handleMessage('coach-custom-pin', customWs as unknown as WebSocket, {
      type: 'member:join',
      pin: 'sharks',
      createRoom: true,
      name: 'Coach',
      role: 'coach',
      passcode: process.env.COACH_PASSCODE || 'BOKKE2027',
      team: null,
      jersey: null,
    });
    const customAttached = customWs.drain().find((m) => m.type === 'room:attached');
    assert.ok(customAttached && customAttached.type === 'room:attached');
    assert.equal(customAttached.pin, 'SHARKS', 'Custom 6-char Coach room PIN must be honored');
  } finally {
    manager.stop();
  }

  // 3. Frontend & PWA Structural Invariant Locks
  const root = process.cwd();
  const pitchCanvasSrc = fs.readFileSync(path.join(root, 'src/components/PitchCanvas.tsx'), 'utf8');
  assert.ok(
    !pitchCanvasSrc.includes('isConnected && p.controllerName && !compactRef.current'),
    'PitchCanvas must NOT hide player names in Pitch+Pad compact mode',
  );
  assert.ok(
    pitchCanvasSrc.includes('if (isConnected && p.controllerName)'),
    'PitchCanvas must render connected player names',
  );

  const tvSrc = fs.readFileSync(path.join(root, 'src/components/TVBroadcastView.tsx'), 'utf8');
  assert.ok(!tvSrc.includes('CoachDrawer'), 'TVBroadcastView must stay free of Coach controls');
  assert.ok(!tvSrc.includes('PlaysDrawer'), 'TVBroadcastView must stay free of Plays drawer controls');
  assert.ok(
    tvSrc.includes('view=controller&source=qr'),
    'TVBroadcastView QR join link must target mobile controller view',
  );

  const audioSrc = fs.readFileSync(path.join(root, 'src/lib/audio.ts'), 'utf8');
  assert.ok(audioSrc.includes('verifyRtcStreams'), 'WebRTC byte-rate verification locked');
  assert.ok(audioSrc.includes('attachFallbackSource'), 'Autoplay Web Audio fallback locked');
  assert.ok(audioSrc.includes('onPlaybackBlocked'), 'Playback unlock notification locked');

  const viteSrc = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');
  assert.ok(viteSrc.includes("display: 'fullscreen'"), 'PWA fullscreen display mode locked');

  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const tvBranchIdx = appSrc.indexOf("if (urlView === 'tv')");
  const mobileBranchIdx = appSrc.indexOf('if (isMobileViewport');
  assert.ok(
    tvBranchIdx !== -1 && mobileBranchIdx !== -1 && tvBranchIdx < mobileBranchIdx,
    'Dedicated ?view=tv cast receiver must render before mobile viewport redirect',
  );

  const phoneCtrlSrc = fs.readFileSync(
    path.join(root, 'src/components/PhoneController.tsx'),
    'utf8',
  );
  assert.ok(
    phoneCtrlSrc.includes('CastScreenModal'),
    'Coach mode must expose screen casting from phone and laptop controllers',
  );

  console.log('LOCK VERIFICATION PASSED: All Pitch Tactics core features & design locks intact.');
}

runLockChecks();
