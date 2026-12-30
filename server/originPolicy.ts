import type { RequestHandler } from 'express';

export function parseAllowedOrigins(configuredOrigins: string | undefined, externalUrl: string | undefined): Set<string> {
  const allowedOrigins = new Set(
    (configuredOrigins || '').split(',').map((origin) => origin.trim()).filter(Boolean)
  );
  if (externalUrl?.trim()) {
    allowedOrigins.add(new URL(externalUrl.trim()).origin);
  }
  return allowedOrigins;
}

export function createOriginGuard(allowedOrigins: ReadonlySet<string>): RequestHandler {
  return (req, res, next) => {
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
  };
}
