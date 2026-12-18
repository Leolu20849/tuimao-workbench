import React, { useEffect, useState } from 'react';
import {
  Target,
  Flame,
  Users,
  Briefcase,
  Send,
  CalendarCheck,
  BadgeDollarSign,
  Award,
  ArrowRight,
  AlertCircle,
  ShieldAlert,
  Sparkles,
  Plus,
  Minus,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { api } from '../lib/api';
import type { DashboardData, PageKey } from '../types';
import { PriorityBadge } from '../components/ui';

export function DashboardPage({
  onNavigate,
  onOpenMatchDemand,
  toast,
}: {
  onNavigate: (page: PageKey) => void;
  onOpenMatchDemand: (demandId: number) => void;
  toast: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyChannel, setBusyChannel] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await api.getDashboard();
      setData(res);
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleDelta = async (channel: 'boss' | 'liepin' | 'linkedin', delta: number) => {
    setBusyChannel(channel);
    try {
      const updated = await api.updateCheckin({ channel, delta });
      setData((prev) =>
        prev
          ? {
              ...prev,
              today: updated,
              funnel: {
                ...prev.funnel,
                outreach_total: Math.max(0, prev.funnel.outreach_total + delta),
              },
            }
          : prev
      );
      if (delta > 0 && updated.total >= updated.target_count && (data?.today.total || 0) < updated.target_count) {
        toast('success', `今日 ${updated.target_count} 条触达目标已达成！`);
      }
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setBusyChannel(null);
    }
  };

  if (loading || !data) {
    return (
      <div className="p-8 space-y-6 animate-pulse">
        <div className="h-8 w-52 bg-slate-200 rounded-lg" />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="h-52 bg-white rounded-2xl border border-slate-200/80" />
          <div className="h-52 lg:col-span-2 bg-white rounded-2xl border border-slate-200/80" />
        </div>
      </div>
    );
  }

  const { today, funnel, gapDemands, checkinHistory, recentActivities, hasConfiguredModel } = data;
  const pct = Math.min(100, Math.round((today.total / Math.max(1, today.target_count)) * 100));
  const isDone = today.total >= today.target_count;
  const zeroRecGaps = gapDemands.filter((d) => (d.rec_count || 0) === 0);

  const funnelCards = [
    { label: '累计触达消息', value: funnel.outreach_total, icon: Send, color: 'text-blue-600 bg-blue-50' },
    { label: '人才库简历', value: funnel.candidates_total, icon: Users, color: 'text-indigo-600 bg-indigo-50' },
    { label: '在招客户需求', value: funnel.active_demands, icon: Briefcase, color: 'text-slate-700 bg-slate-100' },
    { label: '累计推荐', value: funnel.recommended, icon: Sparkles, color: 'text-violet-600 bg-violet-50' },
    { label: '进入面试', value: funnel.interviewing, icon: CalendarCheck, color: 'text-amber-600 bg-amber-50' },
    { label: '谈薪 / Offer', value: funnel.salary_talk, icon: BadgeDollarSign, color: 'text-orange-600 bg-orange-50' },
    { label: '成功入职', value: funnel.onboarded, icon: Award, color: 'text-emerald-600 bg-emerald-50' },
  ];

  return (
    <div className="p-6 lg:p-8 max-w-[1440px] mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">每日作战台</h1>
          <p className="text-xs text-slate-500 mt-1">
            {today.checkin_date} · 聚焦缺口岗位推进与每日寻访触达闭环
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            onClick={() => onNavigate('candidates')}
            className="px-3.5 py-2 text-xs font-medium rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors"
          >
            上传新简历
          </button>
          <button
            onClick={() => onNavigate('matching')}
            className="px-3.5 py-2 text-xs font-medium rounded-xl bg-slate-900 text-white hover:bg-slate-800 transition-colors flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            AI 人岗匹配
          </button>
        </div>
      </div>

      {/* Model setup hint banner */}
      {!hasConfiguredModel && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-blue-50/80 border border-blue-200/80 text-xs">
          <div className="flex items-center gap-2.5 text-blue-900">
            <AlertCircle className="w-4 h-4 text-blue-600 shrink-0" />
            <span>
              尚未配置大模型 API Key（已内置 <strong>MiniMax</strong> 国内/国际站预设）。配置后即可开启多模态简历解析、微信截图更新进度与深度语义匹配。
            </span>
          </div>
          <button
            onClick={() => onNavigate('settings')}
            className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-700 transition-colors shrink-0"
          >
            去填入 MiniMax Key
          </button>
        </div>
      )}

      {/* Funnel metrics row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {funnelCards.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.label}
              className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-col justify-between hover:border-slate-300 transition-colors"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-slate-500">{item.label}</span>
                <span className={`w-7 h-7 rounded-lg flex items-center justify-center ${item.color}`}>
                  <Icon className="w-3.5 h-3.5" />
                </span>
              </div>
              <div className="text-2xl font-semibold text-slate-900 tabular-nums mt-3">{item.value}</div>
            </div>
          );
        })}
      </div>

      {/* Main 2-column grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Daily 50 Outreach Checkin Card */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className={`w-8 h-8 rounded-xl flex items-center justify-center ${isDone ? 'bg-emerald-50 text-emerald-600' : 'bg-blue-50 text-blue-600'}`}>
                  {isDone ? <CheckCircle2 className="w-4 h-4" /> : <Target className="w-4 h-4" />}
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">今日寻访消息打卡</h2>
                  <p className="text-[11px] text-slate-500">BOSS直聘 · 猎聘 · 领英 每日目标 {today.target_count} 条</p>
                </div>
              </div>
              <div className="text-right">
                <div className="text-2xl font-bold tabular-nums text-slate-900">
                  {today.total}
                  <span className="text-xs font-normal text-slate-400"> / {today.target_count}</span>
                </div>
              </div>
            </div>

            {/* Progress bar */}
            <div className="mt-4">
              <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    isDone ? 'bg-emerald-500' : 'bg-blue-600'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="flex items-center justify-between mt-1.5 text-[11px] text-slate-500">
                <span>{isDone ? '今日打卡已达标' : `距离目标还差 ${today.target_count - today.total} 条`}</span>
                <span className="tabular-nums font-medium text-slate-700">{pct}%</span>
              </div>
            </div>

            {/* 3 Channels Quick Controls */}
            <div className="mt-5 space-y-2.5">
              {(
                [
                  { key: 'boss', label: 'BOSS 直聘', count: today.boss_count, dot: 'bg-teal-500' },
                  { key: 'liepin', label: '猎聘网', count: today.liepin_count, dot: 'bg-orange-500' },
                  { key: 'linkedin', label: 'LinkedIn 领英', count: today.linkedin_count, dot: 'bg-blue-600' },
                ] as const
              ).map((ch) => (
                <div
                  key={ch.key}
                  className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-slate-50/80 border border-slate-100"
                >
                  <div className="flex items-center gap-2.5">
                    <span className={`w-2 h-2 rounded-full ${ch.dot}`} />
                    <span className="text-xs font-medium text-slate-700">{ch.label}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-semibold tabular-nums text-slate-900 w-9 text-right mr-1.5">
                      {ch.count}
                    </span>
                    <button
                      disabled={busyChannel === ch.key || ch.count === 0}
                      onClick={() => handleDelta(ch.key, -1)}
                      className="w-7 h-7 rounded-lg bg-white border border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-50 disabled:opacity-40 flex items-center justify-center transition-colors"
                      title="减 1"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <button
                      disabled={busyChannel === ch.key}
                      onClick={() => handleDelta(ch.key, 1)}
                      className="px-2 h-7 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 transition-colors flex items-center"
                    >
                      +1
                    </button>
                    <button
                      disabled={busyChannel === ch.key}
                      onClick={() => handleDelta(ch.key, 5)}
                      className="px-2.5 h-7 rounded-lg bg-white border border-slate-200 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 hover:border-blue-300 transition-colors"
                    >
                      +5
                    </button>
                    <button
                      disabled={busyChannel === ch.key}
                      onClick={() => handleDelta(ch.key, 10)}
                      className="px-2.5 h-7 rounded-lg bg-slate-900 text-[11px] font-medium text-white hover:bg-slate-800 transition-colors"
                    >
                      +10
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 14-day Mini Bar Chart */}
          <div className="mt-6 pt-4 border-t border-slate-100">
            <div className="flex items-center justify-between text-[11px] text-slate-500 mb-3">
              <span>近 14 日触达打卡记录</span>
              <span className="tabular-nums">目标线 {today.target_count}</span>
            </div>
            {checkinHistory.length === 0 ? (
              <div className="text-center py-4 text-xs text-slate-400">今天点击上方 +5 / +10 即可开始记录</div>
            ) : (
              <div className="flex items-end gap-1.5 h-20">
                {checkinHistory.map((item) => {
                  const maxVal = Math.max(today.target_count, ...checkinHistory.map((h) => h.total), 10);
                  const hPct = Math.max(8, Math.round((item.total / maxVal) * 100));
                  const hit = item.total >= item.target_count;
                  return (
                    <div key={item.checkin_date} className="flex-1 flex flex-col items-center gap-1 group">
                      <div className="w-full flex items-end justify-center h-14">
                        <div
                          className={`w-full max-w-[20px] rounded-t-md transition-all ${
                            hit ? 'bg-emerald-500' : 'bg-blue-500/80'
                          }`}
                          style={{ height: `${hPct}%` }}
                          title={`${item.checkin_date}: ${item.total} 条 (BOSS ${item.boss_count} / 猎聘 ${item.liepin_count} / 领英 ${item.linkedin_count})`}
                        />
                      </div>
                      <span className="text-[10px] text-slate-400 tabular-nums">
                        {item.checkin_date.slice(5)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Gap Demands Alert (3 & 4 Linkage) */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                <Flame className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  重点缺口岗位 · 今日优先发消息清单
                </h2>
                <p className="text-[11px] text-slate-500">
                  当前共有 <strong className="text-amber-700 tabular-nums">{zeroRecGaps.length}</strong> 个「重点关注」岗位尚无推荐，建议优先定向触达
                </p>
              </div>
            </div>
            <button
              onClick={() => onNavigate('demands')}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 flex items-center gap-1"
            >
              全部需求 <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {gapDemands.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-12 text-center">
              <Briefcase className="w-8 h-8 text-slate-300 mb-2" />
              <p className="text-xs text-slate-500">暂无重点关注需求，去「客户需求台账」一键导入你的 Excel 吧</p>
              <button
                onClick={() => onNavigate('demands')}
                className="mt-3 px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium"
              >
                导入台账
              </button>
            </div>
          ) : (
            <div className="space-y-2.5 overflow-y-auto max-h-[380px] pr-1">
              {gapDemands.map((d) => {
                const isZero = (d.rec_count || 0) === 0;
                return (
                  <div
                    key={d.id}
                    className={`p-3.5 rounded-xl border transition-all flex items-start justify-between gap-3 ${
                      isZero
                        ? 'bg-amber-50/35 border-amber-200/70 hover:border-amber-300'
                        : 'bg-slate-50/50 border-slate-200/60 hover:border-slate-300'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-slate-900">
                          {d.group_name ? `${d.group_name} · ` : ''}
                          {d.company_name}
                        </span>
                        <PriorityBadge priority={d.priority} />
                        {d.category === 'special' && (
                          <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-indigo-50 text-indigo-700 border border-indigo-200/70">
                            新专项
                          </span>
                        )}
                        {isZero ? (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-rose-50 text-rose-600 border border-rose-200/70">
                            0 推荐
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-emerald-50 text-emerald-700 border border-emerald-200/70 tabular-nums">
                            已推 {d.rec_count} 人
                          </span>
                        )}
                        {Boolean(d.is_confidential) && (
                          <span
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium rounded bg-rose-100 text-rose-700"
                            title={d.confidential_note}
                          >
                            <ShieldAlert className="w-3 h-3" /> 保密/脱敏
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 mt-1.5 line-clamp-1">{d.directions || '暂无方向描述'}</p>
                      <div className="flex items-center gap-3 mt-1.5 text-[11px] text-slate-400">
                        {d.location && <span>地点：{d.location}</span>}
                        {d.contact_person && <span>对接：{d.contact_person}</span>}
                        {d.max_age && <span>≤{d.max_age}岁</span>}
                        {d.school_requirement && <span>{d.school_requirement}</span>}
                      </div>
                    </div>
                    <button
                      onClick={() => onOpenMatchDemand(d.id)}
                      className="shrink-0 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:border-blue-400 hover:text-blue-700 transition-colors"
                    >
                      库内捞人
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Recent Activities */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5">
        <div className="flex items-center justify-between mb-3.5">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-900">近期跟进与流转动态</h2>
          </div>
          <button
            onClick={() => onNavigate('candidates')}
            className="text-xs text-slate-500 hover:text-slate-800"
          >
            查看全部人才
          </button>
        </div>
        {recentActivities.length === 0 ? (
          <div className="text-xs text-slate-400 py-6 text-center">暂无跟进动态，录入简历或粘贴微信沟通记录后将实时展示</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {recentActivities.map((act) => (
              <div key={act.id} className="py-2.5 flex items-start justify-between gap-4 text-xs">
                <div className="flex items-start gap-2.5 min-w-0">
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-medium shrink-0 mt-0.5">
                    {act.channel}
                  </span>
                  <div className="min-w-0">
                    <span className="font-semibold text-slate-800 mr-2">{act.candidate_name}</span>
                    <span className="text-slate-600">{act.content}</span>
                  </div>
                </div>
                <span className="text-[11px] text-slate-400 tabular-nums shrink-0">{act.created_at}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
