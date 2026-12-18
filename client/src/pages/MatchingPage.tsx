import React, { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  UserCheck,
  Briefcase,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ShieldAlert,
  Loader2,
  Send,
  FileWarning,
} from 'lucide-react';
import { api } from '../lib/api';
import type { Candidate, Demand, MatchResultItem } from '../types';
import { PriorityBadge, SchoolTag } from '../components/ui';

export function MatchingPage({
  initialMode = 'candidate',
  initialCandidateId,
  initialDemandId,
  toast,
}: {
  initialMode?: 'candidate' | 'demand';
  initialCandidateId?: number | null;
  initialDemandId?: number | null;
  toast: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [mode, setMode] = useState<'candidate' | 'demand'>(initialMode);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [demands, setDemands] = useState<Demand[]>([]);
  const [selectedCandidateId, setSelectedCandidateId] = useState<number | ''>(initialCandidateId || '');
  const [selectedDemandId, setSelectedDemandId] = useState<number | ''>(initialDemandId || '');
  const [loading, setLoading] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const [engineInfo, setEngineInfo] = useState<{
    mode: string;
    providerName?: string;
    latencyMs?: number;
    scannedCount?: number;
  } | null>(null);
  const [results, setResults] = useState<MatchResultItem[]>([]);
  const [recommendedKeys, setRecommendedKeys] = useState<Record<string, boolean>>({});

  useEffect(() => {
    Promise.all([api.getCandidates(), api.getDemands()])
      .then(([cands, dems]) => {
        setCandidates(cands);
        setDemands(dems.filter((d) => d.priority !== '已停止'));
      })
      .catch((e) => toast('error', e.message));
  }, []);

  useEffect(() => {
    if (initialCandidateId) {
      setMode('candidate');
      setSelectedCandidateId(initialCandidateId);
      void runMatch('candidate', initialCandidateId);
    }
  }, [initialCandidateId]);

  useEffect(() => {
    if (initialDemandId) {
      setMode('demand');
      setSelectedDemandId(initialDemandId);
      void runMatch('demand', initialDemandId);
    }
  }, [initialDemandId]);

  const runMatch = async (targetMode = mode, overrideId?: number) => {
    const id = overrideId ?? (targetMode === 'candidate' ? Number(selectedCandidateId) : Number(selectedDemandId));
    if (!id) {
      toast('info', targetMode === 'candidate' ? '请先选择一位候选人' : '请先选择一个客户需求');
      return;
    }

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    setLoading(true);
    setErrorMsg('');
    setElapsed(0);
    setResults([]);
    setEngineInfo(null);

    const startTs = Date.now();
    const timer = window.setInterval(() => {
      setElapsed(Math.round((Date.now() - startTs) / 100) / 10);
    }, 200);

    try {
      const res =
        targetMode === 'candidate'
          ? await api.matchByCandidate(id, ac.signal)
          : await api.matchByDemand(id, ac.signal);
      setResults(res.results);
      setEngineInfo({
        mode: res.mode,
        providerName: res.providerName,
        latencyMs: res.latencyMs,
        scannedCount: res.scannedCount,
      });
      if (res.results.length === 0) {
        toast('info', '暂未匹配到合适对象，请先扩充需求台账或人才库');
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') {
        toast('info', '已取消本次匹配');
      } else {
        const msg = e?.message || '匹配请求失败';
        setErrorMsg(msg);
        toast('error', msg);
      }
    } finally {
      window.clearInterval(timer);
      setLoading(false);
      abortRef.current = null;
    }
  };

  const handleRecommend = async (item: MatchResultItem) => {
    const key = `${item.candidate_id}-${item.demand_id}`;
    try {
      await api.createRecommendation({
        candidate_id: item.candidate_id,
        demand_id: item.demand_id,
        stage: '已推荐',
        match_score: item.score,
        match_reason: item.reason,
        risk_notes: item.risks.join('；'),
      });
      setRecommendedKeys((prev) => ({ ...prev, [key]: true }));
      toast('success', `已将「${item.candidate_name}」标记推荐至「${item.company_name}」`);
    } catch (e: any) {
      toast('error', e.message);
    }
  };

  return (
    <div className="p-6 lg:p-8 max-w-[1300px] mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">AI 双层人岗匹配引擎</h1>
          <p className="text-xs text-slate-500 mt-1">
            硬门槛规则校验（年龄 / 学历 / QS与985·211 / 薪酬 / CC·BSH）+ 大模型语义深度打分 + 雷区与保密红线自动预警
          </p>
        </div>

        {/* Mode Switcher */}
        <div className="inline-flex p-1 rounded-xl bg-slate-200/70">
          <button
            onClick={() => {
              setMode('candidate');
              setResults([]);
            }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${
              mode === 'candidate' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <UserCheck className="w-3.5 h-3.5" />
            人找岗（一鱼多吃）
          </button>
          <button
            onClick={() => {
              setMode('demand');
              setResults([]);
            }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${
              mode === 'demand' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Briefcase className="w-3.5 h-3.5" />
            岗找人（库内捞人）
          </button>
        </div>
      </div>

      {/* Selector Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-wrap items-center gap-3">
        {mode === 'candidate' ? (
          <select
            value={selectedCandidateId}
            onChange={(e) => setSelectedCandidateId(e.target.value ? Number(e.target.value) : '')}
            className="flex-1 min-w-[280px] px-3.5 py-2.5 text-xs rounded-xl border border-slate-200 bg-slate-50/50 focus:bg-white focus:outline-none focus:border-blue-500"
          >
            <option value="">选择一位候选人，扫描全库 75+ 客户需求...</option>
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.highest_degree || '学历未知'} · {c.university || '院校未知'}{' '}
                {c.school_tags.length > 0 ? `[${c.school_tags.join('/')}]` : ''} · {c.current_title || c.summary.slice(0, 20)}
              </option>
            ))}
          </select>
        ) : (
          <select
            value={selectedDemandId}
            onChange={(e) => setSelectedDemandId(e.target.value ? Number(e.target.value) : '')}
            className="flex-1 min-w-[280px] px-3.5 py-2.5 text-xs rounded-xl border border-slate-200 bg-slate-50/50 focus:bg-white focus:outline-none focus:border-blue-500"
          >
            <option value="">选择一个在招客户需求，从存量人才库捞出最匹配人选...</option>
            {demands.map((d) => (
              <option key={d.id} value={d.id}>
                [{d.priority}] {d.group_name ? `${d.group_name}-` : ''}
                {d.company_name}（{d.category === 'special' ? '新专项' : '非专项'}）· {d.directions.slice(0, 35)}
              </option>
            ))}
          </select>
        )}

        {loading ? (
          <button
            onClick={() => abortRef.current?.abort()}
            className="px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium hover:bg-rose-100 flex items-center gap-2 transition-colors"
          >
            <Loader2 className="w-4 h-4 animate-spin" />
            取消匹配 ({elapsed.toFixed(1)}s)
          </button>
        ) : (
          <button
            onClick={() => runMatch()}
            className="px-5 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 flex items-center gap-2 transition-colors"
          >
            <Sparkles className="w-4 h-4" />
            开始智能匹配
          </button>
        )}
      </div>

      {/* Live Loading Progress Card */}
      {loading && (
        <div className="bg-white rounded-2xl border border-blue-200/80 p-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-900">
                正在调用大模型进行全库深度语义扫描与硬门槛复核...
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                已用紧凑格式压缩约 60% 上下文，思考模型正在综合评估专业契合度与雷区（最长 90 秒超时保护）
              </div>
            </div>
          </div>
          <span className="text-sm font-semibold tabular-nums text-blue-700 bg-blue-50 px-3 py-1 rounded-lg shrink-0">
            {elapsed.toFixed(1)}s
          </span>
        </div>
      )}

      {/* Error Card */}
      {errorMsg && !loading && (
        <div className="bg-rose-50 rounded-2xl border border-rose-200 p-4 flex items-start gap-2.5 text-xs text-rose-800">
          <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">匹配未完成</div>
            <div className="mt-0.5">{errorMsg}</div>
          </div>
        </div>
      )}

      {/* Engine Mode Info */}
      {engineInfo && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 px-1">
          <span>
            已全量扫描 <strong className="text-slate-900 tabular-nums">{engineInfo.scannedCount ?? results.length}</strong> 条记录，精选输出{' '}
            <strong className="text-slate-900 tabular-nums">{results.length}</strong> 条高匹配方案
          </span>
          <span className="tabular-nums">
            引擎：
            <strong className="text-slate-700">
              {engineInfo.mode === 'ai'
                ? `AI 深度语义 (${engineInfo.providerName}${engineInfo.latencyMs ? ` · ${(engineInfo.latencyMs / 1000).toFixed(1)}s` : ''})`
                : '本地硬门槛规则'}
            </strong>
          </span>
        </div>
      )}

      {/* Results List */}
      {results.length > 0 && (
        <div className="space-y-3.5">
          {results.map((item, idx) => {
            const key = `${item.candidate_id}-${item.demand_id}`;
            const isRec = recommendedKeys[key];
            const scoreColor =
              item.score >= 85
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : item.score >= 70
                  ? 'bg-blue-50 text-blue-700 border-blue-200'
                  : 'bg-amber-50 text-amber-700 border-amber-200';

            return (
              <div
                key={`${key}-${idx}`}
                className="bg-white rounded-2xl border border-slate-200/80 p-5 hover:border-slate-300 transition-all"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-start gap-4 min-w-0 flex-1">
                    {/* Score Box */}
                    <div
                      className={`w-14 h-14 rounded-2xl border flex flex-col items-center justify-center shrink-0 ${scoreColor}`}
                    >
                      <span className="text-xl font-bold tabular-nums leading-none">{item.score}</span>
                      <span className="text-[10px] mt-0.5 opacity-80">匹配分</span>
                    </div>

                    <div className="min-w-0 flex-1">
                      {mode === 'candidate' ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-slate-900">
                            {item.group_name ? `${item.group_name} · ` : ''}
                            {item.company_name}
                          </h3>
                          <PriorityBadge priority={item.priority} />
                          <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-slate-100 text-slate-600">
                            {item.category === 'special' ? '新专项' : '非专项'}
                          </span>
                          {item.location && <span className="text-xs text-slate-400">{item.location}</span>}
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-slate-900">{item.candidate_name}</h3>
                          <span className="text-xs text-slate-600">
                            {item.candidate_degree} · {item.candidate_university}
                          </span>
                          {item.candidate_school_tags.map((t) => (
                            <SchoolTag key={t} tag={t} />
                          ))}
                        </div>
                      )}

                      {mode === 'candidate' && (
                        <p className="text-xs text-slate-500 mt-1 line-clamp-1">{item.directions}</p>
                      )}

                      {/* Hard checks pills */}
                      {item.hard_checks.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mt-2.5">
                          {item.hard_checks.map((hc, i) => (
                            <span
                              key={i}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] border ${
                                hc.status === 'pass'
                                  ? 'bg-emerald-50/70 text-emerald-700 border-emerald-200/70'
                                  : hc.status === 'warn'
                                    ? 'bg-amber-50/80 text-amber-800 border-amber-200/80'
                                    : 'bg-rose-50 text-rose-700 border-rose-200'
                              }`}
                            >
                              {hc.status === 'pass' && <CheckCircle2 className="w-3 h-3" />}
                              {hc.status === 'warn' && <AlertTriangle className="w-3 h-3" />}
                              {hc.status === 'fail' && <XCircle className="w-3 h-3" />}
                              <span>
                                {hc.label}：{hc.detail}
                              </span>
                            </span>
                          ))}
                        </div>
                      )}

                      {/* AI Reason */}
                      <p className="text-xs text-slate-700 leading-relaxed mt-3 bg-slate-50/80 rounded-xl px-3.5 py-2.5 border border-slate-100">
                        <strong className="text-slate-900">契合亮点：</strong>
                        {item.reason}
                      </p>

                      {/* Risks & Confidential Alerts */}
                      {(item.risks.length > 0 || item.confidential_alert || item.no_ai_comment) && (
                        <div className="mt-2.5 flex flex-wrap gap-2">
                          {item.confidential_alert && (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-[11px] font-medium text-rose-700">
                              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                              {item.confidential_alert}
                            </div>
                          )}
                          {item.no_ai_comment && (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-medium text-amber-800">
                              <FileWarning className="w-3.5 h-3.5 shrink-0" />
                              注意：该客户要求推荐报告评述不可 AI 生成
                            </div>
                          )}
                          {item.risks.map((r, ri) => (
                            <div
                              key={ri}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50/70 border border-amber-200/70 text-[11px] text-amber-800"
                            >
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              {r}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Action button */}
                  <button
                    disabled={isRec}
                    onClick={() => handleRecommend(item)}
                    className={`shrink-0 px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-colors ${
                      isRec
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-blue-600 text-white hover:bg-blue-700'
                    }`}
                  >
                    {isRec ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Send className="w-3.5 h-3.5" />}
                    {isRec ? '已加入推荐' : '标记已推荐'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
