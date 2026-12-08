import 'dotenv/config';
import 'express-async-errors';
import express from 'express';
import helmet from 'helmet';
import type { NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDb, initializeDatabase, isDesktopMode, verifyDbConnection } from './server/db.ts';
import { runDatabaseMigrations } from './server/migrations.ts';
import { ensureDailyAutoBackup } from './server/backup.ts';
import { registerLicenseRoutes, requireActiveLicense } from './server/licensing.ts';
import { recoverInterruptedUpdatesOnStartup, registerUpdateRoutes } from './server/updater.ts';
import { ensureSuperAdmin, registerAuthRoutes } from './server/auth.ts';
import { registerSuperAdminRoutes } from './server/routes/superAdmin.ts';
import { registerMasterAndPurchaseRoutes } from './server/routes/masterAndPurchase.ts';
import { registerProductionAndLabourRoutes } from './server/routes/productionAndLabour.ts';
import { registerSalesAndHarvestRoutes } from './server/routes/salesAndHarvest.ts';
import { registerDashboardReportsSettingsRoutes } from './server/routes/dashboardReportsSettings.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  await verifyDbConnection();
  await initializeDatabase();
  await runDatabaseMigrations();
  await ensureSuperAdmin();
  await recoverInterruptedUpdatesOnStartup();

  try {
    await ensureDailyAutoBackup();
  } catch (err) {
    console.warn('Initial daily auto-backup check skipped:', err instanceof Error ? err.message : err);
  }

  // Schedule daily automatic backup check (every 6 hours, idempotent once per calendar day)
  const backupTimer = setInterval(async () => {
    try {
      await ensureDailyAutoBackup();
    } catch (err) {
      console.warn('Scheduled daily auto-backup skipped:', err instanceof Error ? err.message : err);
    }
  }, 6 * 60 * 60 * 1000);
  backupTimer.unref();

  const app = express();
  app.set('trust proxy', 1);
  const isProd = process.env.NODE_ENV === 'production';
  const allowedOrigins = new Set(
    (process.env.CORS_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean)
  );
  app.use(helmet({
    contentSecurityPolicy: isProd
      ? {
          directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
            fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
            imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
            connectSrc: ["'self'"],
            workerSrc: ["'self'", 'blob:'],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            frameAncestors: ["'none'"],
            formAction: ["'self'"],
          },
        }
      : false,
    strictTransportSecurity: isProd ? undefined : false,
  }));
  app.use((req, res, next) => {
    const origin = req.get('Origin');
    if (!origin || origin === `${req.protocol}://${req.get('host')}`) {
      next();
      return;
    }
    if (!allowedOrigins.has(origin)) {
      res.status(403).json({ error: 'Origin not allowed.' });
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
    res.vary('Origin');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });
  app.use(express.json({ limit: '4mb' }));

  const healthCheck = (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'my-nursery-erp',
      desktopMode: isDesktopMode(),
    });
  };
  app.get('/health', healthCheck);
  app.get('/api/health', healthCheck);

  // Licensing routes are registered before the activation gate so customers can view Installation ID & activate offline
  registerLicenseRoutes(app);

  // Enforce offline license activation when running in Desktop mode or when NURSERY_LICENSE_REQUIRED=true
  app.use('/api', requireActiveLicense);

  registerAuthRoutes(app);
  registerSuperAdminRoutes(app);
  registerUpdateRoutes(app);
  registerMasterAndPurchaseRoutes(app);
  registerProductionAndLabourRoutes(app);
  registerSalesAndHarvestRoutes(app);
  registerDashboardReportsSettingsRoutes(app);

  // API 404 handler so /api/* never falls through to SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const httpServer = http.createServer(app);

  if (!isProd) {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : undefined,
        watch: disableHmr ? null : {},
      },
      appType: 'spa',
    });

    if (disableHmr) {
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function injectQuery(url, queryToInject) {
  if (typeof url !== 'string' || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export function createHotContext() {
  const noop = () => {};
  return { data: {}, accept: noop, acceptExports: noop, dispose: noop, prune: noop, invalidate: noop, on: noop, off: noop, send: noop };
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const fallbackDistDir = path.resolve(__dirname, '..', 'dist');
    const resolvedDist = fs.existsSync(distDir) ? distDir : fallbackDistDir;
    if (fs.existsSync(resolvedDist)) {
      app.use(express.static(resolvedDist));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(resolvedDist, 'index.html'));
      });
    }
  }

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    console.error(`[api] Unhandled error for ${req.method} ${req.path}:`, err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  const PORT = Number(process.env.PORT || process.env.DEFAULT_APP_PORT || 3000);
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
    throw new Error('PORT must be a valid TCP port number.');
  }
  const HOST = isDesktopMode() ? '127.0.0.1' : process.env.HOST || '0.0.0.0';

  const server = httpServer.listen(PORT, HOST, () => {
    console.log(`My Nursery ERP listening on http://${HOST}:${PORT}`);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}. Closing My Nursery ERP cleanly...`);
    clearInterval(backupTimer);
    server.close(async () => {
      try {
        await closeDb();
      } catch (error) {
        console.error('Failed to close MySQL connection pool:', error);
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start My Nursery ERP server:', err);
  process.exit(1);
});
