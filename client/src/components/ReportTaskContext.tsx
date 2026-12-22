import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useToast } from './ui';

export interface ReportTaskRecord {
  key: string;
  candidateId: number;
  demandId: number;
  candidateName: string;
  demandTitle: string;
  status: 'running' | 'done' | 'error';
  phase: 'connecting' | 'thinking' | 'streaming' | 'done' | 'error';
  content: string;
  warning: string;
  error: string;
  startedAt: number;
  finishedAt?: number;
}

interface StartReportParams {
  candidateId: number;
  demandId: number;
  candidateName: string;
  demandTitle: string;
  /** If true, auto-persist to existing recommendation archive when finished */
  autoSaveRecommendationId?: number | null;
}

interface ReportTaskContextValue {
  tasks: Record<string, ReportTaskRecord>;
  runningTasks: ReportTaskRecord[];
  getTask: (candidateId?: number | null, demandId?: number | null) => ReportTaskRecord | null;
  startReportGeneration: (params: StartReportParams) => Promise<void>;
  cancelReportGeneration: (candidateId: number, demandId: number) => void;
  updateTaskContent: (candidateId: number, demandId: number, content: string) => void;
}

const ReportTaskContext = createContext<ReportTaskContextValue | null>(null);

export function makeReportTaskKey(candidateId: number, demandId: number): string {
  return `${candidateId}:${demandId}`;
}

export function ReportTaskProvider({ children }: { children: React.ReactNode }) {
  const { toast } = useToast();
  const [tasks, setTasks] = useState<Record<string, ReportTaskRecord>>({});
  const abortMapRef = useRef<Map<string, AbortController>>(new Map());
  const tasksRef = useRef<Record<string, ReportTaskRecord>>({});

  const setTaskRecord = useCallback(
    (key: string, updater: (prev: ReportTaskRecord | undefined) => ReportTaskRecord | undefined) => {
      setTasks((prev) => {
        const nextVal = updater(prev[key]);
        const next = { ...prev };
        if (nextVal) {
          next[key] = nextVal;
        } else {
          delete next[key];
        }
        tasksRef.current = next;
        return next;
      });
    },
    []
  );

  const getTask = useCallback(
    (candidateId?: number | null, demandId?: number | null): ReportTaskRecord | null => {
      if (!candidateId || !demandId) return null;
      return tasks[makeReportTaskKey(candidateId, demandId)] || null;
    },
    [tasks]
  );

  const cancelReportGeneration = useCallback(
    (candidateId: number, demandId: number) => {
      const key = makeReportTaskKey(candidateId, demandId);
      const ac = abortMapRef.current.get(key);
      if (ac) {
        ac.abort();
        abortMapRef.current.delete(key);
      }
      setTaskRecord(key, (prev) =>
        prev
          ? {
              ...prev,
              status: prev.content.trim() ? 'done' : 'error',
              phase: prev.content.trim() ? 'done' : 'error',
              error: prev.content.trim() ? '' : '已手动取消生成',
              finishedAt: Date.now(),
            }
          : undefined
      );
      toast('info', '已取消推荐报告生成');
    },
    [setTaskRecord, toast]
  );

  const updateTaskContent = useCallback(
    (candidateId: number, demandId: number, content: string) => {
      const key = makeReportTaskKey(candidateId, demandId);
      setTaskRecord(key, (prev) => {
        if (!prev) return prev;
        return { ...prev, content };
      });
    },
    [setTaskRecord]
  );

  const startReportGeneration = useCallback(
    async (params: StartReportParams) => {
      const { candidateId, demandId, candidateName, demandTitle, autoSaveRecommendationId } = params;
      const key = makeReportTaskKey(candidateId, demandId);

      // Avoid duplicate concurrent generation for the same candidate + demand
      if (abortMapRef.current.has(key)) {
        toast('info', `「${candidateName}」的推荐报告正在后台生成中`);
        return;
      }

      const ac = new AbortController();
      abortMapRef.current.set(key, ac);

      const startedAt = Date.now();
      setTaskRecord(key, () => ({
        key,
        candidateId,
        demandId,
        candidateName,
        demandTitle,
        status: 'running',
        phase: 'connecting',
        content: '',
        warning: '',
        error: '',
        startedAt,
      }));

      let accumulated = '';
      let streamError = '';

      try {
        const res = await fetch(`/api/candidates/${candidateId}/report/stream`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Workbench-Client': 'local-ui',
          },
          body: JSON.stringify({ demandId }),
          signal: ac.signal,
        });

        if (!res.ok) {
          let errMsg = `生成推荐报告失败 (${res.status})`;
          try {
            const errJson = await res.json();
            if (errJson?.error) errMsg = errJson.error;
          } catch {}
          throw new Error(errMsg);
        }

        if (!res.body) {
          throw new Error('浏览器不支持流式响应读取');
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';

        const handleLine = (rawLine: string) => {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) return;
          const payloadStr = line.slice(5).trim();
          if (!payloadStr) return;
          let evt: any;
          try {
            evt = JSON.parse(payloadStr);
          } catch {
            return;
          }
          if (evt.type === 'meta') {
            if (evt.noAiCommentWarning) {
              setTaskRecord(key, (prev) =>
                prev
                  ? {
                      ...prev,
                      warning: '该客户明确禁止 AI 生成评述，候选人简评区已留白，请填入候选人原始自评！',
                    }
                  : prev
              );
            }
          } else if (evt.type === 'thinking') {
            setTaskRecord(key, (prev) => (prev ? { ...prev, phase: 'thinking' } : prev));
          } else if (evt.type === 'chunk' && typeof evt.chunk === 'string') {
            accumulated += evt.chunk;
            const snapshot = accumulated;
            setTaskRecord(key, (prev) =>
              prev ? { ...prev, phase: 'streaming', content: snapshot } : prev
            );
          } else if (evt.type === 'error') {
            streamError = evt.error || '生成推荐报告失败';
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          for (const ln of lines) handleLine(ln);
        }
        if (buffer.trim()) handleLine(buffer);

        if (streamError) {
          throw new Error(streamError);
        }

        const finalContent = accumulated.trim();
        setTaskRecord(key, (prev) =>
          prev
            ? {
                ...prev,
                status: 'done',
                phase: 'done',
                content: finalContent || prev.content,
                finishedAt: Date.now(),
              }
            : prev
        );

        // If an existing recommendation record is linked, auto-save so it's safely persisted on disk too
        if (autoSaveRecommendationId && finalContent) {
          try {
            await api.saveRecommendationReport(autoSaveRecommendationId, finalContent);
            toast('success', `「${candidateName}」推荐报告已生成并自动保存归档`);
          } catch {
            toast('success', `「${candidateName}」推荐报告已生成，随时可重新打开查看或导出`);
          }
        } else {
          toast('success', `「${candidateName}」推荐报告已生成，随时可重新打开查看或导出`);
        }
      } catch (err: any) {
        if (ac.signal.aborted) {
          return;
        }
        const msg = err?.message || '生成推荐报告失败';
        setTaskRecord(key, (prev) =>
          prev
            ? {
                ...prev,
                status: 'error',
                phase: 'error',
                error: msg,
                finishedAt: Date.now(),
              }
            : prev
        );
        toast('error', `「${candidateName}」推荐报告生成失败：${msg}`);
      } finally {
        if (abortMapRef.current.get(key) === ac) {
          abortMapRef.current.delete(key);
        }
      }
    },
    [setTaskRecord, toast]
  );

  const runningTasks = Object.values(tasks).filter((t) => t.status === 'running');

  return (
    <ReportTaskContext.Provider
      value={{
        tasks,
        runningTasks,
        getTask,
        startReportGeneration,
        cancelReportGeneration,
        updateTaskContent,
      }}
    >
      {children}
    </ReportTaskContext.Provider>
  );
}

export function useReportTasks(): ReportTaskContextValue {
  const ctx = useContext(ReportTaskContext);
  if (!ctx) {
    throw new Error('useReportTasks must be used within ReportTaskProvider');
  }
  return ctx;
}
