import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import { WebSocketServer } from 'ws';
import { RoomManager } from './server/roomManager.ts';
import { generateRugbyPhase, type GeneratePhaseRequest } from './server/playGenerator.ts';
import type { ClientMessage } from './src/shared/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env['PORT']) || 3000;
const IS_PROD = process.env['NODE_ENV'] === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const roomManager = new RoomManager();
  roomManager.start();

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'pitch-tactics' });
  });

  app.get('/api/room/:pin', (req, res) => {
    const summary = roomManager.getRoomSummary(req.params.pin);
    if (!summary) {
      res.status(404).json({ error: 'Room not found' });
      return;
    }
    res.json(summary);
  });

  app.post('/api/plays/generate-phase', async (req, res) => {
    try {
      const body = req.body as Partial<GeneratePhaseRequest> | undefined;
      if (!body || !body.previousStep || !Array.isArray(body.previousStep.players)) {
        res.status(400).json({ error: 'Invalid phase request payload.' });
        return;
      }
      const mode = body.mode === 'players' ? 'players' : 'text';
      const description = typeof body.description === 'string' ? body.description.trim() : '';
      const hasPlayerInstructions =
        body.playerInstructions &&
        Object.values(body.playerInstructions).some(
          (v) => typeof v === 'string' && v.trim().length > 0,
        );

      if (mode === 'text' && !description) {
        res.status(400).json({ error: 'Describe what happens in this phase first.' });
        return;
      }
      if (mode === 'players' && !hasPlayerInstructions && !description) {
        res.status(400).json({ error: 'Enter at least one player instruction or a phase cue.' });
        return;
      }

      const result = await generateRugbyPhase({
        formation: body.formation ?? 'open_play_center',
        zone: body.zone ?? 'halfway',
        lineoutOrder: Array.isArray(body.lineoutOrder)
          ? body.lineoutOrder.map((n) => Number(n)).filter((n) => n >= 1 && n <= 15)
          : undefined,
        phaseNumber: Math.max(1, Math.min(12, Math.round(Number(body.phaseNumber) || 1))),
        mode,
        description,
        playerInstructions: body.playerInstructions ?? {},
        autoFillUnmentioned: Boolean(body.autoFillUnmentioned),
        previousStep: body.previousStep,
      });

      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate phase.';
      const errStatus = (err as { status?: number } | null)?.status;
      console.error('Play phase generation error:', err);
      const status = msg.includes('GEMINI_API_KEY')
        ? 503
        : errStatus === 429 || /RESOURCE_EXHAUSTED|usage limit/i.test(msg)
          ? 429
          : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.use('/api', (req, res) => {
    if (req.path === '/plays/transcribe-voice') {
      res.status(410).json({
        error:
          'Voice-to-text now runs directly in your browser. Hard-refresh this page to load the latest version.',
      });
      return;
    }
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const server = http.createServer(app);

  // Real-time WebSocket Server attached to HTTP server on port 3000.
  // Use noServer so non-/ws upgrades (e.g. Vite HMR) are never aborted with HTTP 400.
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      if (url.pathname === '/ws') {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    const clientId = crypto.randomUUID();

    ws.on('message', (raw) => {
      try {
        const parsed = JSON.parse(raw.toString()) as ClientMessage;
        if (!parsed || typeof parsed.type !== 'string') return;
        roomManager.handleMessage(clientId, ws, parsed);
      } catch (err) {
        console.error('Malformed WebSocket payload:', err);
      }
    });

    ws.on('close', () => {
      roomManager.handleDisconnect(clientId);
    });

    ws.on('error', (err) => {
      console.error('WebSocket client error:', err);
      roomManager.handleDisconnect(clientId);
    });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: process.env['DISABLE_HMR'] === 'true' ? false : { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Pitch Tactics server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Pitch Tactics server:', err);
  process.exit(1);
});
