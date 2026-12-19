import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Briefcase,
  Kanban,
  LayoutDashboard,
  Loader2,
  Plus,
  Search,
  Settings,
  Sparkles,
  Upload,
  Users,
  CornerDownLeft,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type { Candidate, Demand, PageKey } from '../types';
import { PriorityBadge, StatusBadge } from './ui';

interface CommandItem {
  id: string;
  group: 'pages' | 'actions' | 'candidates' | 'demands';
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
  icon: React.ReactNode;
  onSelect: () => void;
}

export function CommandPalette({
  open,
  onClose,
  onNavigate,
  onOpenCandidate,
  onOpenDemand,
  onQuickAction,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (page: PageKey) => void;
  onOpenCandidate: (id: number) => void;
  onOpenDemand: (id: number) => void;
  onQuickAction: (action: 'new-task' | 'upload-resume' | 'import-demands') => void;
}) {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [demands, setDemands] = useState<Demand[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  // Debounced live search across candidates & demands
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    const delay = trimmed ? 220 : 0;
    let cancelled = false;

    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const [cands, dems] = await Promise.all([
          api.getCandidates(trimmed ? { search: trimmed } : undefined),
          api.getDemands(trimmed ? { q: trimmed } : undefined),
        ]);
        if (!cancelled) {
          setCandidates(cands.slice(0, trimmed ? 6 : 4));
          setDemands(dems.slice(0, trimmed ? 6 : 4));
        }
      } catch {
        // ignore transient search errors
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, delay);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const items = useMemo<CommandItem[]>(() => {
    const q = query.trim().toLowerCase();

    const pageItems: CommandItem[] = [
      {
        id: 'page-dashboard',
        group: 'pages',
        title: '每日作战台',
        subtitle: '打卡统计 · Call List · 重点缺口预警',
        icon: <LayoutDashboard className="w-4 h-4 text-slate-500" />,
        onSelect: () => {
          onNavigate('dashboard');
          onClose();
        },
      },
      {
        id: 'page-pipeline',
        group: 'pages',
        title: '全局推进看板（Pipeline）',
        subtitle: '6 列在途拖拽推进 · 面试时间 · 客户反馈与停滞预警',
        icon: <Kanban className="w-4 h-4 text-blue-600" />,
        onSelect: () => {
          onNavigate('pipeline');
          onClose();
        },
      },
      {
        id: 'page-demands',
        group: 'pages',
        title: '客户需求台账',
        subtitle: '非专项与新专项 · Excel 预览增量导入',
        icon: <Briefcase className="w-4 h-4 text-slate-500" />,
        onSelect: () => {
          onNavigate('demands');
          onClose();
        },
      },
      {
        id: 'page-candidates',
        group: 'pages',
        title: '人才库与跟进中枢',
        subtitle: '多维组合筛选 · 批量状态 · 实时 SSE 解析简历',
        icon: <Users className="w-4 h-4 text-slate-500" />,
        onSelect: () => {
          onNavigate('candidates');
          onClose();
        },
      },
      {
        id: 'page-matching',
        group: 'pages',
        title: 'AI 人岗匹配',
        subtitle: '一鱼多吃与库内捞人 · 破冰话术与 Word 报告',
        icon: <Sparkles className="w-4 h-4 text-indigo-600" />,
        onSelect: () => {
          onNavigate('matching');
          onClose();
        },
      },
      {
        id: 'page-settings',
        group: 'pages',
        title: '模型与系统配置',
        subtitle: '多厂商密钥 · Token 用量统计 · 伴侣插件与热备份',
        icon: <Settings className="w-4 h-4 text-slate-500" />,
        onSelect: () => {
          onNavigate('settings');
          onClose();
        },
      },
    ];

    const actionItems: CommandItem[] = [
      {
        id: 'act-new-task',
        group: 'actions',
        title: '快捷新建待办动作',
        subtitle: '跳转每日作战台并立即打开新建待办弹窗',
        icon: <Plus className="w-4 h-4 text-emerald-600" />,
        onSelect: () => {
          onQuickAction('new-task');
          onClose();
        },
      },
      {
        id: 'act-upload-resume',
        group: 'actions',
        title: '批量上传 / 解析简历',
        subtitle: '打开实时 SSE 进度批量简历解析弹窗（支持 .pdf/.docx/.doc/图片）',
        icon: <Upload className="w-4 h-4 text-blue-600" />,
        onSelect: () => {
          onQuickAction('upload-resume');
          onClose();
        },
      },
      {
        id: 'act-import-demands',
        group: 'actions',
        title: '导入 Excel 客户需求台账',
        subtitle: '两步预览确认流（支持跳过重复或增量 Upsert）',
        icon: <Upload className="w-4 h-4 text-indigo-600" />,
        onSelect: () => {
          onQuickAction('import-demands');
          onClose();
        },
      },
    ];

    const filteredPages = q
      ? pageItems.filter((p) => `${p.title} ${p.subtitle || ''}`.toLowerCase().includes(q))
      : pageItems;
    const filteredActions = q
      ? actionItems.filter((a) => `${a.title} ${a.subtitle || ''}`.toLowerCase().includes(q))
      : actionItems;

    const candItems: CommandItem[] = candidates.map((c) => ({
      id: `cand-${c.id}`,
      group: 'candidates',
      title: c.name,
      subtitle: [c.highest_degree, c.university, c.current_company, c.current_title].filter(Boolean).join(' · '),
      badge: <StatusBadge status={c.status} />,
      icon: <Users className="w-4 h-4 text-blue-600" />,
      onSelect: () => {
        onOpenCandidate(c.id);
        onClose();
      },
    }));

    const demandItems: CommandItem[] = demands.map((d) => ({
      id: `demand-${d.id}`,
      group: 'demands',
      title: `${d.group_name ? `${d.group_name} · ` : ''}${d.company_name}`,
      subtitle: [d.location, d.directions].filter(Boolean).join(' · '),
      badge: <PriorityBadge priority={d.priority} />,
      icon: <Briefcase className="w-4 h-4 text-indigo-600" />,
      onSelect: () => {
        onOpenDemand(d.id);
        onClose();
      },
    }));

    if (q) {
      return [...candItems, ...demandItems, ...filteredActions, ...filteredPages];
    }
    return [...filteredActions, ...filteredPages, ...candItems, ...demandItems];
  }, [query, candidates, demands, onNavigate, onOpenCandidate, onOpenDemand, onQuickAction, onClose]);

  useEffect(() => {
    setActiveIndex(0);
  }, [items.length, query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (items.length === 0 ? 0 : (prev + 1) % items.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => (items.length === 0 ? 0 : (prev - 1 + items.length) % items.length));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        items[activeIndex]?.onSelect();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, items, activeIndex, onClose]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector(`[data-cmd-idx="${activeIndex}"]`) as HTMLElement | null;
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  if (!open) return null;

  const groupLabels: Record<CommandItem['group'], string> = {
    candidates: '候选人档案（回车直达详情抽屉）',
    demands: '客户需求台账（回车直达详情抽屉）',
    actions: '快捷操作',
    pages: '切换工作区页面',
  };

  let runningIdx = -1;
  const groupsOrder: CommandItem['group'][] = query.trim()
    ? ['candidates', 'demands', 'actions', 'pages']
    : ['actions', 'pages', 'candidates', 'demands'];

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center pt-[11vh] bg-slate-900/40 backdrop-blur-[2px] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="全局命令面板"
    >
      <div className="w-full max-w-2xl bg-white rounded-2xl border border-slate-200/90 shadow-2xl overflow-hidden animate-fade-in-scale">
        {/* Search Input Header */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-100">
          {searching ? (
            <Loader2 className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
          ) : (
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
          )}
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索候选人姓名/院校/公司、客户需求方向，或输入指令直达页面..."
            className="flex-1 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none bg-transparent"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <kbd className="px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[10px] font-medium text-slate-500">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div ref={listRef} className="max-h-[58vh] overflow-y-auto py-2">
          {items.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              未找到与「{query}」匹配的候选人、需求或命令
            </div>
          ) : (
            groupsOrder.map((grp) => {
              const grpItems = items.filter((i) => i.group === grp);
              if (grpItems.length === 0) return null;
              return (
                <div key={grp} className="mb-1.5 last:mb-0">
                  <div className="px-4 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    {groupLabels[grp]}
                  </div>
                  <div className="px-2 space-y-0.5">
                    {grpItems.map((item) => {
                      runningIdx += 1;
                      const idx = runningIdx;
                      const active = idx === activeIndex;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-cmd-idx={idx}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={item.onSelect}
                          className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left transition-colors ${
                            active ? 'bg-slate-900 text-white' : 'text-slate-800 hover:bg-slate-100/80'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <span
                              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                                active ? 'bg-white/15 text-white' : 'bg-slate-100'
                              }`}
                            >
                              {item.icon}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold truncate">{item.title}</div>
                              {item.subtitle && (
                                <div
                                  className={`text-[11px] truncate mt-0.5 ${
                                    active ? 'text-slate-300' : 'text-slate-500'
                                  }`}
                                >
                                  {item.subtitle}
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {!active && item.badge}
                            {active && <CornerDownLeft className="w-3.5 h-3.5 text-slate-300" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
          <div className="flex items-center gap-3">
            <span>↑↓ 选择</span>
            <span>↵ 打开</span>
            <span>ESC 关闭</span>
          </div>
          <span className="tabular-nums">共 {items.length} 项</span>
        </div>
      </div>
    </div>
  );
}
