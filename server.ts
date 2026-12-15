import 'dotenv/config';
import 'express-async-errors';
import express from 'express';
import helmet from 'helmet';
import type { NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTrustProxyHops } from './server/config.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';
  const isDesktop = process.env.NURSERY_DESKTOP_MODE === 'true';
  let applicationReady = false;
  let backupTimer: NodeJS.Timeout | undefined;
  let closeDatabase: (() => Promise<void>) | undefined;

  app.set('trust proxy', parseTrustProxyHops(process.env.TRUST_PROXY_HOPS));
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
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key, X-Client-Edited-At, X-Client-Device-Id');
    res.setHeader('Access-Control-Expose-Headers', 'X-Server-Time');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
    res.vary('Origin');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });
  app.use((_req, res, next) => {
    res.setHeader('X-Server-Time', String(Date.now()));
    next();
  });
  app.use(express.json({ limit: '4mb' }));

  const healthCheck = (_req: Request, res: Response) => {
    res.status(applicationReady ? 200 : 503).json({
      status: applicationReady ? 'ok' : 'starting',
      service: 'my-nursery-erp',
      desktopMode: isDesktop,
    });
  };
  app.get('/health', healthCheck);
  app.get('/api/health', healthCheck);

  app.use('/api', (_req, res, next) => {
    if (!applicationReady) {
      res.setHeader('Retry-After', '5');
      res.status(503).json({ error: 'Application is starting.' });
      return;
    }
    next();
  });

  const httpServer = http.createServer(app);

  const port = Number(process.env.PORT ?? process.env.DEFAULT_APP_PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be a valid TCP port number.');
  }
  const host = isDesktop && !isProd ? '127.0.0.1' : '0.0.0.0';
  const server = httpServer.listen(port, host, () => {
    console.log(`My Nursery ERP listening on http://${host}:${port}`);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}. Closing My Nursery ERP cleanly...`);
    if (backupTimer) {
      clearInterval(backupTimer);
    }
    server.close(async () => {
      try {
        await closeDatabase?.();
      } catch (error) {
        console.error('Failed to close MySQL connection pool:', error);
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  const initializeApplication = async () => {
    const database = await import('./server/db.ts');
    closeDatabase = database.closeDb;
    await database.verifyDbConnection();
    await database.initializeDatabase();

    const { runDatabaseMigrations } = await import('./server/migrations.ts');
    const migrationStatus = await runDatabaseMigrations();
    console.info(
      `[database] Schema migrations ready at version ${migrationStatus.currentVersion}` +
      (migrationStatus.appliedNow.length > 0
        ? `; applied ${migrationStatus.appliedNow.map((version) => `v${version}`).join(', ')}`
        : '; no pending migrations')
    );

    const [
      { ensureDailyAutoBackup },
      { registerLicenseRoutes, requireActiveLicense },
      { recoverInterruptedUpdatesOnStartup, registerUpdateRoutes },
      { ensureSuperAdmin, registerAuthRoutes },
      { registerSuperAdminRoutes },
      { registerMasterAndPurchaseRoutes },
      { registerProductionAndLabourRoutes },
      { registerSalesAndHarvestRoutes },
      { registerUnitsAndBookingsRoutes },
      { registerTaskRoutes },
      { registerHrRoutes },
      { registerSeedPacketRoutes },
      { registerDashboardReportsSettingsRoutes },
      { idempotentTenantWrite },
    ] = await Promise.all([
      import('./server/backup.ts'),
      import('./server/licensing.ts'),
      import('./server/updater.ts'),
      import('./server/auth.ts'),
      import('./server/routes/superAdmin.ts'),
      import('./server/routes/masterAndPurchase.ts'),
      import('./server/routes/productionAndLabour.ts'),
      import('./server/routes/salesAndHarvest.ts'),
      import('./server/routes/unitsAndBookings.ts'),
      import('./server/routes/tasks.ts'),
      import('./server/routes/hr.ts'),
      import('./server/routes/seedPackets.ts'),
      import('./server/routes/dashboardReportsSettings.ts'),
      import('./server/offlineIdempotency.ts'),
    ]);

    await ensureSuperAdmin();
    await recoverInterruptedUpdatesOnStartup();

    // Licensing routes are registered before the activation gate so customers can view Installation ID & activate offline.
    registerLicenseRoutes(app);
    app.use('/api', requireActiveLicense);
    app.use('/api', idempotentTenantWrite);
    registerAuthRoutes(app);
    registerSuperAdminRoutes(app);
    registerUpdateRoutes(app);
    registerMasterAndPurchaseRoutes(app);
    registerProductionAndLabourRoutes(app);
    registerSalesAndHarvestRoutes(app);
    registerUnitsAndBookingsRoutes(app);
    registerTaskRoutes(app);
    registerHrRoutes(app);
    registerSeedPacketRoutes(app);
    registerDashboardReportsSettingsRoutes(app);

    app.use('/api', (_req, res) => {
      res.status(404).json({ error: 'API endpoint not found.' });
    });

    if (!isProd) {
      const disableHmr = process.env.DISABLE_HMR === 'true';
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: disableHmr ? false : true,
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

    try {
      await ensureDailyAutoBackup();
    } catch (err) {
      console.warn('Initial daily auto-backup check skipped:', err instanceof Error ? err.message : err);
    }

    backupTimer = setInterval(async () => {
      try {
        await ensureDailyAutoBackup();
      } catch (err) {
        console.warn('Scheduled daily auto-backup skipped:', err instanceof Error ? err.message : err);
      }
    }, 6 * 60 * 60 * 1000);
    backupTimer.unref();

    applicationReady = true;
    console.log('My Nursery ERP startup completed; readiness checks are passing.');
  };

  server.once('listening', () => {
    void initializeApplication().catch((err) => {
      console.error('Failed to start My Nursery ERP application:', err);
      if (backupTimer) {
        clearInterval(backupTimer);
      }
      server.close(async () => {
        try {
          await closeDatabase?.();
        } catch (error) {
          console.error('Failed to close MySQL connection pool:', error);
        }
        process.exit(1);
      });
      setTimeout(() => process.exit(1), 5000).unref();
    });
  });
}

startServer().catch((err) => {
  console.error('Failed to bind My Nursery ERP server:', err);
  process.exit(1);
});
