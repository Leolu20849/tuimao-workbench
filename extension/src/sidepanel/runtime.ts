import type { BackgroundMessage, BackgroundResponse } from '../shared/types.ts';

export async function sendBgMessage<T>(message: BackgroundMessage): Promise<BackgroundResponse<T>> {
  try {
    const response = (await chrome.runtime.sendMessage(message)) as BackgroundResponse<T> | undefined;
    if (!response) {
      return { ok: false, code: 'UNKNOWN', error: '插件后台服务无响应，请重新打开侧边栏' };
    }
    return response;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '与插件后台通信失败';
    return { ok: false, code: 'UNKNOWN', error: msg };
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  let textarea: HTMLTextAreaElement | null = null;
  try {
    textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea?.remove();
  }
}

export function openExternalUrl(url: string): void {
  if (!url) return;
  try {
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      void chrome.tabs.create({ url });
      return;
    }
  } catch {
    // Fall back to window.open below
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || '');
}

/**
 * Downscales Retina 2x screenshots to maxWidth (default 1440px) JPEG so vision models
 * receive crisp OCR-ready images at ~1/4 the visual tokens and ~1/15 the payload size.
 */
export async function compressScreenshotDataUrl(
  dataUrl: string,
  maxWidth = 1440,
  quality = 0.82
): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return dataUrl;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const srcW = img.naturalWidth || img.width;
        const srcH = img.naturalHeight || img.height;
        if (!srcW || !srcH) {
          resolve(dataUrl);
          return;
        }
        const scale = srcW > maxWidth ? maxWidth / srcW : 1;
        const dstW = Math.max(1, Math.round(srcW * scale));
        const dstH = Math.max(1, Math.round(srcH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = dstW;
        canvas.height = dstH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, dstW, dstH);
        const out = canvas.toDataURL('image/jpeg', quality);
        resolve(out && out.length < dataUrl.length ? out : dataUrl);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}
