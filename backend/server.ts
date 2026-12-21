import express from 'express';
import path from 'path';
import fs from 'fs';
import 'dotenv/config';
import { apiRouter } from './server/api.ts';
import { getDb } from './server/db.ts';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Initialize database on boot
  getDb();

  // Security headers (iframe-friendly, no X-Frame-Options blocking AI Studio preview)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Preserve raw JSON body strictly for webhook HMAC signature verification
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as express.Request).rawBody = buf.toString('utf8');
      },
    }),
  );

  // Mount REST API v1
  app.use('/api/v1', apiRouter);

  // Global API error handler
  app.use('/api', (err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[ChitConnect API Error]', err.message);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  });

  const isProd = process.env.NODE_ENV === 'production' || !fs.existsSync(path.resolve(process.cwd(), 'node_modules/vite'));
  if (!isProd && process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      configFile: path.resolve(process.cwd(), 'vite.config.ts'),
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`ChitConnect server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ChitConnect server:', err);
  process.exit(1);
});
