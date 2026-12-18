import React, { useEffect } from 'react';
import { X, AlertTriangle, CheckCircle2, Info } from 'lucide-react';

export function PriorityBadge({ priority }: { priority: string }) {
  const map: Record<string, string> = {
    重点关注: 'bg-amber-50 text-amber-700 border-amber-200/80',
    佛系推进: 'bg-sky-50 text-sky-700 border-sky-200/80',
    基本无反馈: 'bg-slate-100 text-slate-600 border-slate-200/80',
    已停止: 'bg-rose-50 text-rose-600 border-rose-200/70 line-through',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded-md border ${
        map[priority] || 'bg-slate-100 text-slate-600 border-slate-200'
      }`}
    >
      {priority}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    新入库: 'bg-slate-100 text-slate-700 border-slate-200',
    已触达: 'bg-blue-50 text-blue-700 border-blue-200',
    沟通中: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    已推荐: 'bg-violet-50 text-violet-700 border-violet-200',
    面试中: 'bg-amber-50 text-amber-700 border-amber-200',
    谈薪中: 'bg-orange-50 text-orange-700 border-orange-200',
    Offer: 'bg-teal-50 text-teal-700 border-teal-200',
    已入职: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    暂不考虑: 'bg-slate-100 text-slate-400 border-slate-200',
    已淘汰: 'bg-rose-50 text-rose-600 border-rose-200',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded-md border ${
        map[status] || 'bg-slate-100 text-slate-600 border-slate-200'
      }`}
    >
      {status}
    </span>
  );
}

export function SchoolTag({ tag }: { tag: string }) {
  const isTop = ['QS50', 'C9'].includes(tag);
  const isHigh = ['QS100', '985'].includes(tag);
  const cls = isTop
    ? 'bg-indigo-50 text-indigo-700 border-indigo-200/80'
    : isHigh
      ? 'bg-blue-50 text-blue-700 border-blue-200/80'
      : 'bg-slate-100 text-slate-600 border-slate-200/80';
  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold rounded border ${cls}`}>
      {tag}
    </span>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidth = 'max-w-2xl',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 backdrop-blur-[2px] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidth} bg-white rounded-2xl border border-slate-200/90 shadow-2xl overflow-hidden animate-fade-in-scale max-h-[88vh] flex flex-col`}
      >
        <div className="flex items-start justify-between px-6 py-4 border-b border-slate-100">
          <div>
            <h3 className="text-[15px] font-semibold text-slate-900">{title}</h3>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="overflow-y-auto px-6 py-5 flex-1">{children}</div>
      </div>
    </div>
  );
}

export function SlideOver({
  open,
  onClose,
  title,
  subtitle,
  headerRight,
  width = 'max-w-2xl',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerRight?: React.ReactNode;
  width?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-900/25 backdrop-blur-[1.5px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${width} bg-white h-full border-l border-slate-200/90 shadow-2xl flex flex-col animate-slide-in-right`}
      >
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-100 bg-white sticky top-0 z-10">
          <div className="min-w-0">
            <h3 className="text-[16px] font-semibold text-slate-900 truncate">{title}</h3>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5 truncate">{subtitle}</p>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {headerRight}
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </div>
  );
}

export interface ToastItem {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

export function ToastContainer({ toasts, onRemove }: { toasts: ToastItem[]; onRemove: (id: number) => void }) {
  return (
    <div className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2 max-w-sm">
      {toasts.map((t) => (
        <div
          key={t.id}
          onClick={() => onRemove(t.id)}
          className={`flex items-start gap-2.5 px-4 py-3 rounded-xl border shadow-lg text-xs font-medium cursor-pointer animate-fade-in-scale ${
            t.type === 'success'
              ? 'bg-white border-emerald-200 text-slate-800'
              : t.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : 'bg-slate-900 border-slate-800 text-white'
          }`}
        >
          {t.type === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />}
          {t.type === 'error' && <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />}
          {t.type === 'info' && <Info className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />}
          <span className="leading-relaxed">{t.message}</span>
        </div>
      ))}
    </div>
  );
}
