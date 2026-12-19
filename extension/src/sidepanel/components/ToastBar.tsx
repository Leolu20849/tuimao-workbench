import { AlertCircle, CheckCircle2, Info } from 'lucide-react';

export interface ToastMessage {
  id: number;
  type: 'success' | 'error' | 'info';
  text: string;
}

export function ToastBar({ toasts }: { toasts: ToastMessage[] }) {
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-3 left-3 right-3 z-50 flex flex-col gap-1.5 pointer-events-none">
      {toasts.map((t) => {
        const tone = {
          success: 'bg-emerald-900 text-white border-emerald-700',
          error: 'bg-rose-900 text-white border-rose-700',
          info: 'bg-slate-900 text-white border-slate-700',
        }[t.type];

        const Icon =
          t.type === 'success' ? CheckCircle2 : t.type === 'error' ? AlertCircle : Info;

        return (
          <div
            key={t.id}
            className={`animate-fade-in pointer-events-auto flex items-center gap-2 rounded-lg border px-3 py-2 text-[11.5px] shadow-md ${tone}`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span className="leading-snug">{t.text}</span>
          </div>
        );
      })}
    </div>
  );
}
