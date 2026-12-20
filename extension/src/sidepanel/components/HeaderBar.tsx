import { Compass, RefreshCw, Settings } from 'lucide-react';
import type { SiteInfo } from '../../shared/types.ts';

interface HeaderBarProps {
  connected: boolean;
  appVersion: string;
  site: SiteInfo | null;
  scanning: boolean;
  showSettings: boolean;
  onRescan: () => void;
  onToggleSettings: () => void;
}

const BADGE_CLASSES: Record<SiteInfo['badgeTone'], string> = {
  teal: 'bg-teal-50 text-teal-700 border-teal-200/80',
  orange: 'bg-orange-50 text-orange-700 border-orange-200/80',
  blue: 'bg-blue-50 text-blue-700 border-blue-200/80',
  sky: 'bg-sky-50 text-sky-700 border-sky-200/80',
  indigo: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
  slate: 'bg-slate-100 text-slate-600 border-slate-200/80',
};

export function HeaderBar({
  connected,
  appVersion,
  site,
  scanning,
  showSettings,
  onRescan,
  onToggleSettings,
}: HeaderBarProps) {
  return (
    <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0 shadow-[0_1px_2px_rgba(15,23,42,0.18)]">
            <Compass className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[13px] font-semibold tracking-tight text-slate-900 truncate">
                腿毛伴侣
              </span>
              <span
                className="relative flex h-2 w-2 shrink-0"
                title={connected ? `已连接工作台 ${appVersion ? `v${appVersion}` : ''}` : '未连接工作台'}
              >
                {connected && (
                  <span className="status-pulse-ring absolute inline-flex h-full w-full rounded-full bg-emerald-400" />
                )}
                <span
                  className={`relative inline-flex rounded-full h-2 w-2 ${
                    connected ? 'bg-emerald-500' : 'bg-amber-400'
                  }`}
                />
              </span>
              {site && (
                <span
                  className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium border truncate max-w-[104px] ${
                    BADGE_CLASSES[site.badgeTone]
                  }`}
                  title={site.label}
                >
                  {site.label}
                </span>
              )}
            </div>
            <div className="text-[10px] text-slate-400 leading-tight truncate tabular-nums">
              {connected
                ? `本地工作台已就绪${appVersion ? ` · v${appVersion}` : ''}`
                : '请先完成本地工作台配对'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onRescan}
            disabled={scanning || !connected}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium text-slate-700 bg-slate-100/90 hover:bg-slate-200/80 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
            title="重新扫描当前页面并刷新匹配结果（快捷键 R）"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin text-blue-600' : ''}`} />
            <span>扫描</span>
          </button>
          <button
            type="button"
            onClick={onToggleSettings}
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
              showSettings
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-600 border-slate-200/90 hover:bg-slate-50 hover:text-slate-900'
            }`}
            title="连接与配对设置"
            aria-label="连接与配对设置"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}
