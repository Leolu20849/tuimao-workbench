import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { ROOT_DIR, UPLOADS_DIR } from './db/database.js';
import { dashboardRouter } from './routes/dashboard.js';
import { demandsRouter } from './routes/demands.js';
import { candidatesRouter } from './routes/candidates.js';
import { matchingRouter } from './routes/matching.js';
import { settingsRouter } from './routes/settings.js';
import { tasksRouter } from './routes/tasks.js';
import { extensionRouter } from './routes/extension.js';
import { reportsRouter } from './routes/reports.js';

const LOCAL_HOST_RE = /^(127\.0\.0\.1|localhost)(:\d+)?$/i;
const CHROME_EXTENSION_ORIGIN_RE = /^chrome-extension:\/\/[a-z0-9_-]+$/i;

export function isChromeExtensionOrigin(origin: string): boolean {
  return CHROME_EXTENSION_ORIGIN_RE.test(origin.trim().replace(/\/+$/, ''));
}

export function buildAllowedOrigins(port: number): Set<string> {
  return new Set([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    'http://127.0.0.1:3888',
    'http://localhost:3888',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ]);
}

export function isAllowedLocalOrigin(
  origin: string,
  allowedOrigins: Set<string>,
  hostHeader?: string
): boolean {
  const normalized = origin.trim().replace(/\/+$/, '');
  if (allowedOrigins.has(normalized)) return true;
  if (hostHeader && LOCAL_HOST_RE.test(hostHeader.trim())) {
    const sameHostOrigin = `http://${hostHeader.trim()}`;
    if (normalized === sameHostOrigin) return true;
  }
  return false;
}

function parseRefererOrigin(referer: string): string | null {
  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}

export function createApp(port = Number(process.env.PORT) || 3888) {
  const app = express();
  const allowedOrigins = buildAllowedOrigins(port);

  // Strict local-only CORS & cross-site request guard (with controlled chrome-extension://* allowlist for /api/extension/*)
  const localSecurityGuard: express.RequestHandler = (req, res, next) => {
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const refererHeader = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';
    const secFetchSite = typeof req.headers['sec-fetch-site'] === 'string' ? req.headers['sec-fetch-site'].trim().toLowerCase() : '';
    const hostHeader = typeof req.headers.host === 'string' ? req.headers.host : undefined;
    const isExtensionEndpoint =
      req.baseUrl === '/api' && (req.path === '/extension' || req.path.startsWith('/extension/'));

    // Chrome Extension bridge: allow chrome-extension://* ONLY on /api/extension/* (token verified by extensionRouter)
    if (isExtensionEndpoint && originHeader && isChromeExtensionOrigin(originHeader)) {
      res.setHeader('Access-Control-Allow-Origin', originHeader);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Workbench-Token');
      if (req.method === 'OPTIONS') {
        return res.status(204).end();
      }
      return next();
    }

    if (secFetchSite === 'cross-site') {
      return res.status(403).json({ error: '拒绝跨站请求访问本地工作台资源' });
    }

    if (originHeader) {
      if (!isAllowedLocalOrigin(originHeader, allowedOrigins, hostHeader)) {
        return res.status(403).json({ error: `拒绝未授权来源的跨域请求：${originHeader}` });
      }
      res.setHeader('Access-Control-Allow-Origin', originHeader);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Workbench-Client, X-Workbench-Token');
      if (req.method === 'OPTIONS') {
        return res.status(204).end();
      }
    }

    if (refererHeader) {
      const refOrigin = parseRefererOrigin(refererHeader);
      const allowedRef =
        refOrigin &&
        (isAllowedLocalOrigin(refOrigin, allowedOrigins, hostHeader) ||
          (isExtensionEndpoint && isChromeExtensionOrigin(refOrigin)));
      if (!allowedRef) {
        return res.status(403).json({ error: '拒绝非本机来源 Referer 访问敏感接口或附件' });
      }
    }

    next();
  };

  app.use(express.json({ limit: '25mb' }));
  app.use(express.urlencoded({ extended: true, limit: '25mb' }));

  // Protect both /api and /uploads against cross-site data exfiltration
  app.use('/api', localSecurityGuard);
  app.use('/uploads', localSecurityGuard, (_req, res, next) => {
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  // Static uploaded files
  app.use('/uploads', express.static(UPLOADS_DIR));

  // API routes
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/demands', demandsRouter);
  app.use('/api/candidates', candidatesRouter);
  app.use('/api/matching', matchingRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/tasks', tasksRouter);
  app.use('/api/extension', extensionRouter);
  app.use('/api/reports', reportsRouter);

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', time: new Date().toISOString() });
  });

  // Serve built frontend in production
  const clientDist = path.join(ROOT_DIR, 'client', 'dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return app;
}
