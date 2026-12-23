import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT_DIR } from '../db/database.js';

export interface MacOcrPageResult {
  path: string;
  text: string;
  lineCount: number;
  durationMs: number;
  error?: string | null;
}

export interface MacOcrResult {
  ok: boolean;
  text: string;
  pages: MacOcrPageResult[];
  durationMs: number;
  error?: string;
}

export function getMacOcrBinaryPath(): string {
  return path.join(ROOT_DIR, 'server', 'assets', 'mac-ocr');
}

export function isMacOcrAvailable(): boolean {
  if (process.platform !== 'darwin') return false;
  if (process.env.TUIMAO_DISABLE_MAC_OCR === '1') return false;
  const bin = getMacOcrBinaryPath();
  try {
    fs.accessSync(bin, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function ocrFilesWithMacVision(filePaths: string[]): Promise<MacOcrResult> {
  const startedAt = Date.now();
  if (!isMacOcrAvailable() || filePaths.length === 0) {
    return Promise.resolve({
      ok: false,
      text: '',
      pages: [],
      durationMs: 0,
      error: 'macOS Apple Vision OCR 不可用',
    });
  }

  const bin = getMacOcrBinaryPath();
  return new Promise((resolve) => {
    execFile(
      bin,
      filePaths,
      { timeout: 30_000, maxBuffer: 12 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const elapsed = Date.now() - startedAt;
        if (err && !stdout?.trim()) {
          resolve({
            ok: false,
            text: '',
            pages: [],
            durationMs: elapsed,
            error: stderr?.trim() || err.message || 'Apple Vision OCR 执行失败',
          });
          return;
        }
        try {
          const parsed = JSON.parse(String(stdout || '{}')) as {
            ok?: boolean;
            combinedText?: string;
            pages?: MacOcrPageResult[];
            totalDurationMs?: number;
          };
          const text = String(parsed.combinedText || '').trim();
          resolve({
            ok: Boolean(parsed.ok && text.length > 0),
            text,
            pages: Array.isArray(parsed.pages) ? parsed.pages : [],
            durationMs: Number(parsed.totalDurationMs) || elapsed,
          });
        } catch (parseErr: any) {
          resolve({
            ok: false,
            text: '',
            pages: [],
            durationMs: elapsed,
            error: parseErr?.message || 'Apple Vision OCR 输出解析失败',
          });
        }
      }
    );
  });
}

export async function ocrDataUrlsWithMacVision(imageDataUrls: string[]): Promise<MacOcrResult> {
  if (!isMacOcrAvailable() || imageDataUrls.length === 0) {
    return {
      ok: false,
      text: '',
      pages: [],
      durationMs: 0,
      error: 'macOS Apple Vision OCR 不可用',
    };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-ocr-'));
  const files: string[] = [];

  try {
    for (let i = 0; i < imageDataUrls.length; i++) {
      const raw = imageDataUrls[i];
      const m = raw.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\r\n]+)$/i);
      if (!m) continue;
      const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
      const fp = path.join(tmpDir, `page-${i + 1}.${ext}`);
      fs.writeFileSync(fp, Buffer.from(m[2].replace(/\s+/g, ''), 'base64'));
      files.push(fp);
    }

    if (files.length === 0) {
      return { ok: false, text: '', pages: [], durationMs: 0, error: '没有可识别的有效图片数据' };
    }

    return await ocrFilesWithMacVision(files);
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
}
