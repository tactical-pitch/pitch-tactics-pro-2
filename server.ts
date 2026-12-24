import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import { WebSocketServer } from 'ws';
import { RoomManager } from './server/roomManager.ts';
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

  app.use('/api', (req, res) => {
    if (req.path === '/plays/transcribe-voice' || req.path === '/plays/generate-phase') {
      res.status(410).json({
        error:
          'Play Designer is now 100% manual. Hard-refresh this page to load the latest version.',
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
    const enableHmr = process.env['ENABLE_HMR'] === 'true';
    const vite = await createViteServer({
      plugins: enableHmr
        ? []
        : [
            {
              name: 'disable-vite-hmr-client-ws',
              enforce: 'post',
              transform(code, id) {
                const cleanId = id.replace(/\\/g, '/').replace(/\?.*$/, '');
                if (cleanId.endsWith('/vite/dist/client/client.mjs')) {
                  const patched = code
                    .replace(
                      'transport.connect(createHMRHandler(handleMessage));',
                      '/* Vite HMR WebSocket disabled */',
                    )
                    .replace(
                      'else throw new SendBeforeConnectError("send was called before connect");',
                      'else return;',
                    )
                    .replace(
                      'else throw new SendBeforeConnectError("invoke was called before connect");',
                      'else return void 0;',
                    )
                    .replace('await waitForSuccessfulPing(url.href);', 'return;');
                  if (patched !== code) {
                    return { code: patched, map: null };
                  }
                }
                return undefined;
              },
            },
          ],
      server: {
        middlewareMode: true,
        hmr: enableHmr ? { server } : false,
        ws: enableHmr ? { server } : false,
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
