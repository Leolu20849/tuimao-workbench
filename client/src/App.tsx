import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Briefcase,
  Users,
  Sparkles,
  Settings,
  Compass,
} from 'lucide-react';
import type { PageKey } from './types';
import { api } from './lib/api';
import { DashboardPage } from './pages/DashboardPage';
import { DemandsPage } from './pages/DemandsPage';
import { CandidatesPage } from './pages/CandidatesPage';
import { MatchingPage } from './pages/MatchingPage';
import { SettingsPage } from './pages/SettingsPage';
import { ToastContainer, type ToastItem } from './components/ui';

export function App() {
  const [page, setPage] = useState<PageKey>('dashboard');
  const [matchMode, setMatchMode] = useState<'candidate' | 'demand'>('candidate');
  const [matchCandidateId, setMatchCandidateId] = useState<number | null>(null);
  const [matchDemandId, setMatchDemandId] = useState<number | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [unreadAlertsCount, setUnreadAlertsCount] = useState(0);

  const refreshAlertsCount = useCallback(async () => {
    try {
      const res = await api.getMatchAlerts(true);
      setUnreadAlertsCount(res.unreadCount || 0);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void refreshAlertsCount();
    const timer = window.setInterval(() => {
      void refreshAlertsCount();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [refreshAlertsCount]);

  const toast = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  const openMatchCandidate = (candidateId: number) => {
    setMatchMode('candidate');
    setMatchCandidateId(candidateId);
    setMatchDemandId(null);
    setPage('matching');
  };

  const openMatchDemand = (demandId: number) => {
    setMatchMode('demand');
    setMatchDemandId(demandId);
    setMatchCandidateId(null);
    setPage('matching');
  };

  const navItems: Array<{ key: PageKey; label: string; desc: string; icon: React.ComponentType<any> }> = [
    { key: 'dashboard', label: '每日作战台', desc: '打卡与缺口预警', icon: LayoutDashboard },
    { key: 'demands', label: '客户需求台账', desc: '非专项与新专项', icon: Briefcase },
    { key: 'candidates', label: '人才库', desc: '简历与微信跟进', icon: Users },
    { key: 'matching', label: 'AI 人岗匹配', desc: '一鱼多吃与捞人', icon: Sparkles },
    { key: 'settings', label: '模型与提醒', desc: 'MiniMax / 多厂商', icon: Settings },
  ];

  return (
    <div className="min-h-screen flex bg-[#F7F8FA] text-slate-900">
      {/* macOS-style Left Sidebar */}
      <aside className="w-[232px] shrink-0 bg-[#F1F3F6] border-r border-slate-200/80 flex flex-col justify-between sticky top-0 h-screen select-none">
        <div>
          {/* Brand Header */}
          <div className="px-5 pt-6 pb-5">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-slate-900 text-white flex items-center justify-center shadow-sm">
                <Compass className="w-4 h-4" />
              </div>
              <div>
                <div className="text-sm font-semibold tracking-tight text-slate-900 leading-tight">腿毛工作台</div>
                <div className="text-[10px] text-slate-500 mt-0.5">本地化猎头智能中枢</div>
              </div>
            </div>
          </div>

          {/* Navigation */}
          <nav className="px-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = page === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => setPage(item.key)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-all ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm border border-slate-200/80'
                      : 'text-slate-600 hover:bg-slate-200/50 hover:text-slate-900 border border-transparent'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-600' : 'text-slate-400'}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-semibold leading-tight">{item.label}</span>
                      {(item.key === 'matching' || item.key === 'dashboard') && unreadAlertsCount > 0 && (
                        <span
                          className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-semibold tabular-nums leading-none"
                          title={`有 ${unreadAlertsCount} 条高匹配机会预警`}
                        >
                          {unreadAlertsCount > 99 ? '99+' : unreadAlertsCount}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5 truncate">{item.desc}</div>
                  </div>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Footer Local Badge */}
        <div className="p-4 border-t border-slate-200/70">
          <div className="px-3 py-2.5 rounded-xl bg-white/80 border border-slate-200/70 text-[11px] text-slate-500 space-y-1">
            <div className="flex items-center gap-1.5 font-medium text-slate-700">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              100% 本地隐私存储
            </div>
            <div className="text-[10px] text-slate-400 leading-relaxed">
              数据保存于本机 SQLite，支持直接用 Chrome 安装为桌面独立应用
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <main className="flex-1 min-w-0 overflow-y-auto">
        {page === 'dashboard' && (
          <DashboardPage
            onNavigate={setPage}
            onOpenMatchDemand={openMatchDemand}
            onOpenMatchCandidate={openMatchCandidate}
            onAlertsChanged={refreshAlertsCount}
            toast={toast}
          />
        )}
        {page === 'demands' && (
          <DemandsPage onOpenMatchDemand={openMatchDemand} toast={toast} />
        )}
        {page === 'candidates' && (
          <CandidatesPage onOpenMatchCandidate={openMatchCandidate} toast={toast} />
        )}
        {page === 'matching' && (
          <MatchingPage
            initialMode={matchMode}
            initialCandidateId={matchCandidateId}
            initialDemandId={matchDemandId}
            onAlertsChanged={refreshAlertsCount}
            toast={toast}
          />
        )}
        {page === 'settings' && <SettingsPage toast={toast} />}
      </main>

      <ToastContainer
        toasts={toasts}
        onRemove={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}

export default App;
