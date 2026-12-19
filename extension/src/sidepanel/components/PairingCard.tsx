import { useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Link2, Loader2, ShieldCheck, X } from 'lucide-react';
import type { ExtensionConfig } from '../../shared/types.ts';

interface PairingCardProps {
  config: ExtensionConfig;
  connected: boolean;
  connectionError: string | null;
  testing: boolean;
  canClose: boolean;
  onSaveAndTest: (nextConfig: ExtensionConfig) => Promise<void>;
  onClose: () => void;
}

export function PairingCard({
  config,
  connected,
  connectionError,
  testing,
  canClose,
  onSaveAndTest,
  onClose,
}: PairingCardProps) {
  const [apiBase, setApiBase] = useState(config.apiBase || 'http://127.0.0.1:3888');
  const [token, setToken] = useState(config.token || '');
  const [showToken, setShowToken] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveAndTest({
      apiBase: apiBase.trim() || 'http://127.0.0.1:3888',
      token: token.trim(),
    });
  };

  return (
    <section className="bg-white rounded-xl border border-slate-200/90 shadow-xs p-3.5 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
            <Link2 className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-[13px] font-semibold text-slate-900">
              {connected ? '连接与配对设置' : '连接本地腿毛工作台'}
            </h2>
            <p className="text-[11px] text-slate-500">
              所有采集数据仅发往本机工作台，100% 本地私有存储
            </p>
          </div>
        </div>
        {canClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            aria-label="关闭设置"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {!connected && (
        <div className="rounded-lg bg-slate-50 border border-slate-200/70 p-2.5 text-[11px] text-slate-600 space-y-1">
          <div className="font-medium text-slate-800 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            首次配对 3 步完成：
          </div>
          <ol className="list-decimal list-inside space-y-0.5 text-slate-500">
            <li>启动本地「腿毛工作台」（默认端口 3888）</li>
            <li>打开工作台「设置页」复制 Chrome 插件配对 Token</li>
            <li>粘贴到下方并点击「测试连接」即可自动开启雷达</li>
          </ol>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-2.5">
        <div>
          <label className="block text-[11px] font-medium text-slate-700 mb-1">
            配对 Token（X-Workbench-Token）
          </label>
          <div className="relative">
            <input
              type={showToken ? 'text' : 'password'}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="粘贴工作台设置页生成的 Token"
              className="w-full rounded-lg border border-slate-200 bg-white pl-2.5 pr-8 py-1.5 text-[12px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 font-mono"
            />
            <button
              type="button"
              onClick={() => setShowToken((prev) => !prev)}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              aria-label={showToken ? '隐藏 Token' : '显示 Token'}
            >
              {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-700 mb-1">
            本地服务地址
          </label>
          <input
            type="text"
            value={apiBase}
            onChange={(e) => setApiBase(e.target.value)}
            placeholder="http://127.0.0.1:3888"
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 font-mono"
          />
        </div>

        {connectionError && (
          <div className="rounded-lg bg-rose-50 border border-rose-200 px-2.5 py-2 text-[11px] text-rose-700">
            {connectionError}
          </div>
        )}

        <button
          type="submit"
          disabled={testing}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-[12px] font-medium py-2 transition-colors cursor-pointer"
        >
          {testing ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>正在测试连接...</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>测试连接并保存</span>
            </>
          )}
        </button>
      </form>
    </section>
  );
}
