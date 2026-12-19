import express from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { db, ROOT_DIR, UPLOADS_DIR } from './db/database.js';
import { dashboardRouter } from './routes/dashboard.js';
import { demandsRouter } from './routes/demands.js';
import { candidatesRouter } from './routes/candidates.js';
import { matchingRouter } from './routes/matching.js';
import { settingsRouter } from './routes/settings.js';
import { tasksRouter } from './routes/tasks.js';
import { extensionRouter } from './routes/extension.js';
import { reportsRouter } from './routes/reports.js';
import { resolveSafePath, ValidationError } from './utils/validate.js';

const SERVER_STARTED_AT = Date.now();
const SERVER_VERSION = (() => {
  try {
    const pkgPath = path.join(ROOT_DIR, 'server', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
    return String(pkg.version || '1.0.0');
  } catch {
    return '1.0.0';
  }
})();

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

  // Protect both /api and /uploads against cross-site data exfiltration & path traversal
  app.use('/api', localSecurityGuard);
  app.use('/uploads', localSecurityGuard, (req, res, next) => {
    let decodedPath = req.path;
    try {
      decodedPath = decodeURIComponent(req.path);
    } catch {
      return res.status(400).json({ error: '无效的文件路径编码' });
    }
    if (decodedPath.includes('..') || decodedPath.includes('\0') || decodedPath.includes('\\')) {
      return res.status(403).json({ error: '拒绝非法路径访问' });
    }
    if (decodedPath !== '/' && !resolveSafePath(UPLOADS_DIR, decodedPath)) {
      return res.status(403).json({ error: '拒绝越权目录访问' });
    }
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  // Static uploaded files
  app.use('/uploads', express.static(UPLOADS_DIR, { dotfiles: 'deny' }));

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
    let dbOk = false;
    let fts5Ok = false;
    try {
      const row = db.prepare('SELECT 1 as ok').get() as { ok: number } | undefined;
      dbOk = row?.ok === 1;
    } catch {
      dbOk = false;
    }
    if (dbOk) {
      try {
        db.prepare('SELECT COUNT(*) as c FROM candidates_fts').get();
        fts5Ok = true;
      } catch {
        fts5Ok = false;
      }
    }
    const ok = dbOk;
    res.status(ok ? 200 : 503).json({
      ok,
      status: ok ? 'ok' : 'degraded',
      time: new Date().toISOString(),
      uptimeSec: Math.floor((Date.now() - SERVER_STARTED_AT) / 1000),
      dbOk,
      fts5Ok,
      version: SERVER_VERSION,
      nodeVersion: process.version,
    });
  });

  // Return JSON 404 for unknown /api/* routes instead of HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: '请求的 API 接口不存在' });
  });

  // Serve built frontend in production
  const clientDist = path.join(ROOT_DIR, 'client', 'dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // Unified global 4-argument Express error handler (never expose raw HTML stack traces)
  app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      return next(err);
    }

    if (err instanceof multer.MulterError) {
      const msgMap: Record<string, string> = {
        LIMIT_FILE_SIZE: '上传文件体积超出限制，请压缩后重试',
        LIMIT_FILE_COUNT: '单次上传文件数量超出上限，请分批上传',
        LIMIT_UNEXPECTED_FILE: '上传字段名不合法或文件数量超出限制',
      };
      return res.status(400).json({
        error: msgMap[err.code] || `文件上传参数错误：${err.message}`,
        code: err.code,
      });
    }

    if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in err)) {
      return res.status(400).json({ error: '请求体 JSON 格式无效，请检查语法' });
    }

    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: '请求体超出大小限制' });
    }

    if (err instanceof ValidationError) {
      return res.status(err.statusCode).json({ error: err.message });
    }

    if (err?.status && Number.isInteger(err.status) && err.status >= 400 && err.status < 500) {
      return res.status(err.status).json({ error: String(err.message || '请求参数有误') });
    }

    console.error('[Server Error]', err?.message || err);
    return res.status(500).json({ error: '服务器内部错误，请稍后重试' });
  });

  return app;
}
