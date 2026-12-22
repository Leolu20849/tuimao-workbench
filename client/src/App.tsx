import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Kanban,
  Briefcase,
  Users,
  Sparkles,
  Settings,
  Compass,
  Search,
  Loader2,
} from 'lucide-react';
import type { PageKey } from './types';
import { api } from './lib/api';
import { DashboardPage } from './pages/DashboardPage';
import { PipelinePage } from './pages/PipelinePage';
import { DemandsPage } from './pages/DemandsPage';
import { CandidatesPage } from './pages/CandidatesPage';
import { MatchingPage } from './pages/MatchingPage';
import { SettingsPage } from './pages/SettingsPage';
import { ToastProvider } from './components/ui';
import { MatchingProvider, useMatching } from './components/MatchingContext';
import { ReportTaskProvider, useReportTasks } from './components/ReportTaskContext';
import { CommandPalette } from './components/CommandPalette';

type CandidateTab = 'profile' | 'communication' | 'delivery';

interface HashRoute {
  page: PageKey;
  entityId: number | null;
  tab: CandidateTab | null;
}

const VALID_PAGES = new Set<PageKey>([
  'dashboard',
  'pipeline',
  'demands',
  'candidates',
  'matching',
  'settings',
]);

function parseHashRoute(hashStr: string): HashRoute {
  const raw = hashStr.replace(/^#\/?/, '');
  const [pathPart, queryPart = ''] = raw.split('?');
  const cleaned = pathPart.trim();
  let tab: CandidateTab | null = null;
  if (queryPart) {
    const t = new URLSearchParams(queryPart).get('tab');
    if (t === 'profile' || t === 'communication' || t === 'delivery') tab = t;
  }
  if (!cleaned) return { page: 'dashboard', entityId: null, tab: null };
  const parts = cleaned.split('/').filter(Boolean);
  const rawPage = (parts[0] || 'dashboard') as PageKey;
  const page: PageKey = VALID_PAGES.has(rawPage) ? rawPage : 'dashboard';
  let entityId: number | null = null;
  if ((page === 'candidates' || page === 'demands') && parts[1]) {
    const n = Number(parts[1]);
    if (Number.isInteger(n) && n > 0) entityId = n;
  }
  if (page !== 'candidates' || !entityId) tab = null;
  return { page, entityId, tab };
}

function formatHashRoute(
  page: PageKey,
  entityId?: number | null,
  tab?: CandidateTab | null
): string {
  if ((page === 'candidates' || page === 'demands') && entityId && entityId > 0) {
    const suffix = page === 'candidates' && tab && tab !== 'profile' ? `?tab=${tab}` : '';
    return `#/${page}/${entityId}${suffix}`;
  }
  return `#/${page}`;
}

function AppShell() {
  const [route, setRoute] = useState<HashRoute>(() => parseHashRoute(window.location.hash));
  const matching = useMatching();
  const reportTasks = useReportTasks();
  const [unreadAlertsCount, setUnreadAlertsCount] = useState(0);
  const [pipelineInFlightCount, setPipelineInFlightCount] = useState(0);
  const [cmdOpen, setCmdOpen] = useState(false);

  // Quick action triggers dispatched from CommandPalette
  const [pendingQuickAction, setPendingQuickAction] = useState<
    'new-task' | 'upload-resume' | 'import-demands' | null
  >(null);

  const navigate = useCallback(
    (nextPage: PageKey, entityId: number | null = null, tab: CandidateTab | null = null) => {
      const normalizedTab = nextPage === 'candidates' && entityId ? tab : null;
      const targetHash = formatHashRoute(nextPage, entityId, normalizedTab);
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
      setRoute({ page: nextPage, entityId, tab: normalizedTab });
    },
    []
  );

  // Ensure default hash exists & stay synced with browser Back/Forward and external deep links
  useEffect(() => {
    if (!window.location.hash) {
      window.history.replaceState(null, '', '#/dashboard');
    }
    const onHashChange = () => {
      setRoute(parseHashRoute(window.location.hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Global Cmd+K / Ctrl+K shortcut for Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const refreshAlertsCount = useCallback(async () => {
    try {
      const res = await api.getMatchAlerts(true);
      setUnreadAlertsCount(res.unreadCount || 0);
    } catch {
      // ignore
    }
  }, []);

  const refreshPipelineCount = useCallback(async () => {
    try {
      const res = await api.getPipeline();
      const sc = res.stageCounts || {};
      const inFlight =
        (sc['待推荐'] || 0) +
        (sc['已推荐'] || 0) +
        (sc['面试中'] || 0) +
        (sc['谈薪中'] || 0) +
        (sc['Offer'] || 0);
      setPipelineInFlightCount(inFlight);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void refreshAlertsCount();
    void refreshPipelineCount();
    const timer = window.setInterval(() => {
      void refreshAlertsCount();
      void refreshPipelineCount();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [refreshAlertsCount, refreshPipelineCount]);

  const openMatchCandidate = useCallback(
    (candidateId: number) => {
      matching.selectTargetAndOpen('candidate', candidateId);
      navigate('matching');
    },
    [matching, navigate]
  );

  const openMatchDemand = useCallback(
    (demandId: number) => {
      matching.selectTargetAndOpen('demand', demandId);
      navigate('matching');
    },
    [matching, navigate]
  );

  const openCandidateDrawer = useCallback(
    (candidateId: number, section?: 'pipeline') => {
      navigate('candidates', candidateId, section === 'pipeline' ? 'communication' : null);
    },
    [navigate]
  );

  const openDemandDrawer = useCallback(
    (demandId: number) => {
      navigate('demands', demandId);
    },
    [navigate]
  );

  const handleQuickAction = useCallback(
    (action: 'new-task' | 'upload-resume' | 'import-demands') => {
      setPendingQuickAction(action);
      if (action === 'new-task') navigate('dashboard');
      else if (action === 'upload-resume') navigate('candidates');
      else if (action === 'import-demands') navigate('demands');
    },
    [navigate]
  );

  const navItems: Array<{ key: PageKey; label: string; desc: string; icon: React.ComponentType<any> }> = [
    { key: 'dashboard', label: '工作总览', desc: '寻访统计与缺口预警', icon: LayoutDashboard },
    { key: 'pipeline', label: '推进看板', desc: '全局在途拖拽追踪', icon: Kanban },
    { key: 'demands', label: '职位管理', desc: '非专项与新专项', icon: Briefcase },
    { key: 'candidates', label: '人才库', desc: '简历与微信跟进', icon: Users },
    { key: 'matching', label: 'AI 人岗匹配', desc: '多岗匹配与人才库检索', icon: Sparkles },
    { key: 'settings', label: '模型与提醒', desc: '多厂商 / Token统计', icon: Settings },
  ];

  const page = route.page;

  // Inform global MatchingContext whether the MatchingPage is currently visible
  useEffect(() => {
    matching.setMatchingPageActive(page === 'matching');
  }, [page, matching]);

  // Compute sidebar live indicator for AI matching
  const runningMatchingTab =
    matching.tasks.demand.status === 'running'
      ? 'demand'
      : matching.tasks.candidate.status === 'running'
        ? 'candidate'
        : null;
  const sidebarMatchingElapsedSec = runningMatchingTab
    ? matching.getElapsedSeconds(runningMatchingTab)
    : 0;

  return (
    <div className="min-h-screen flex bg-[#F7F8FA] text-slate-900">
      {/* macOS-style Left Sidebar */}
      <aside className="w-[238px] shrink-0 bg-[#F1F3F6] border-r border-slate-200/80 flex flex-col justify-between sticky top-0 h-screen select-none">
        <div>
          {/* Brand Header */}
          <div className="px-5 pt-6 pb-4">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-slate-900 text-white flex items-center justify-center shadow-sm">
                <Compass className="w-4 h-4 text-blue-400" />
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
                  type="button"
                  onClick={() => navigate(item.key)}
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
                      {item.key === 'pipeline' && pipelineInFlightCount > 0 && (
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold tabular-nums leading-none ${
                            active ? 'bg-blue-600 text-white' : 'bg-blue-100 text-blue-700'
                          }`}
                          title={`当前共有 ${pipelineInFlightCount} 条在途推荐`}
                        >
                          {pipelineInFlightCount > 99 ? '99+' : pipelineInFlightCount}
                        </span>
                      )}
                      {item.key === 'matching' && runningMatchingTab && (
                        <span
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200/80 text-[10px] font-semibold tabular-nums leading-none shrink-0"
                          title={`后台正在进行${runningMatchingTab === 'demand' ? '岗找人' : '人找岗'}匹配（已耗时 ${sidebarMatchingElapsedSec}s）`}
                          data-testid="sidebar-matching-running"
                        >
                          <Loader2 className="w-2.5 h-2.5 animate-spin" />
                          {sidebarMatchingElapsedSec}s
                        </span>
                      )}
                      {item.key === 'matching' && !runningMatchingTab && matching.hasAnyUnseenResult && (
                        <span
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[10px] font-semibold leading-none shrink-0"
                          title="后台 AI 匹配结果已就绪，点击查看"
                          data-testid="sidebar-matching-ready"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          结果就绪
                        </span>
                      )}
                      {((item.key === 'matching' && !runningMatchingTab && !matching.hasAnyUnseenResult) ||
                        item.key === 'dashboard') &&
                        unreadAlertsCount > 0 && (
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

        {/* Bottom Command Palette Trigger + Background Report Indicator + Local Privacy Badge */}
        <div className="p-3.5 border-t border-slate-200/70 space-y-2.5">
          {reportTasks.runningTasks.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const first = reportTasks.runningTasks[0];
                if (first) navigate('candidates', first.candidateId, 'delivery');
              }}
              className="w-full px-3 py-2 rounded-xl bg-blue-50 border border-blue-200/80 text-left text-[11px] text-blue-800 hover:bg-blue-100/70 transition-colors"
              title="推荐报告正在后台生成，关闭弹窗或切换页面不会中断"
            >
              <div className="flex items-center gap-1.5 font-medium">
                <Loader2 className="w-3 h-3 animate-spin shrink-0 text-blue-600" />
                <span className="truncate">
                  后台生成报告 ({reportTasks.runningTasks.length})
                </span>
              </div>
              <div className="text-[10px] text-blue-600/90 truncate mt-0.5">
                {reportTasks.runningTasks[0]?.candidateName} · 点击查看进度
              </div>
            </button>
          )}
          <button
            type="button"
            onClick={() => setCmdOpen(true)}
            className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200/90 hover:border-blue-300 hover:bg-blue-50/30 text-xs text-slate-500 hover:text-slate-800 flex items-center justify-between gap-2 shadow-2xs transition-all"
          >
            <span className="flex items-center gap-2 truncate">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">快捷搜索 / 指令</span>
            </span>
            <kbd className="px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-500 shrink-0">
              ⌘K
            </kbd>
          </button>

          <div className="px-3 py-2 rounded-xl bg-white/75 border border-slate-200/70 text-[11px] text-slate-500 space-y-0.5">
            <div className="flex items-center gap-1.5 font-medium text-slate-700">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              100% 本地隐私存储
            </div>
            <div className="text-[10px] text-slate-400 leading-relaxed">
              本机 SQLite 驱动 · 支持安装为 Mac 独立桌面应用
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <main className="flex-1 min-w-0 overflow-y-auto">
        {page === 'dashboard' && (
          <DashboardPage
            onNavigate={(p) => navigate(p)}
            onOpenMatchDemand={openMatchDemand}
            onOpenMatchCandidate={openMatchCandidate}
            onOpenCandidate={openCandidateDrawer}
            onOpenDemand={openDemandDrawer}
            onAlertsChanged={refreshAlertsCount}
            initialOpenNewTask={pendingQuickAction === 'new-task'}
            onConsumedQuickAction={() => setPendingQuickAction(null)}
          />
        )}
        {page === 'pipeline' && (
          <PipelinePage
            onOpenCandidate={openCandidateDrawer}
            onOpenDemand={openDemandDrawer}
            onNavigate={(p) => navigate(p)}
            onPipelineChanged={(cnt) => setPipelineInFlightCount(cnt)}
          />
        )}
        {page === 'demands' && (
          <DemandsPage
            onOpenMatchDemand={openMatchDemand}
            initialDemandId={route.entityId}
            initialOpenImport={pendingQuickAction === 'import-demands'}
            onConsumedQuickAction={() => setPendingQuickAction(null)}
            onSelectDemandId={(id) => navigate('demands', id)}
          />
        )}
        {page === 'candidates' && (
          <CandidatesPage
            onOpenMatchCandidate={openMatchCandidate}
            initialCandidateId={route.entityId}
            initialTab={route.tab}
            initialOpenUpload={pendingQuickAction === 'upload-resume'}
            onConsumedQuickAction={() => setPendingQuickAction(null)}
            onSelectCandidateId={(id) => navigate('candidates', id)}
          />
        )}
        {page === 'matching' && (
          <MatchingPage
            onAlertsChanged={refreshAlertsCount}
            onPipelineChanged={refreshPipelineCount}
            onOpenCandidate={openCandidateDrawer}
            onOpenDemand={openDemandDrawer}
          />
        )}
        {page === 'settings' && <SettingsPage />}
      </main>

      {/* Global Cmd+K Command Palette */}
      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        onNavigate={(p) => navigate(p)}
        onOpenCandidate={openCandidateDrawer}
        onOpenDemand={openDemandDrawer}
        onQuickAction={handleQuickAction}
      />
    </div>
  );
}

export function App() {
  return (
    <ToastProvider>
      <MatchingProvider>
        <ReportTaskProvider>
          <AppShell />
        </ReportTaskProvider>
      </MatchingProvider>
    </ToastProvider>
  );
}

export default App;
