interface RadarSkeletonProps {
  variant?: 'full' | 'radar-only';
}

export function RadarSkeleton({ variant = 'full' }: RadarSkeletonProps) {
  return (
    <div className="space-y-3 animate-fade-in" aria-busy="true" aria-label="正在扫描页面并计算岗位匹配">
      {/* Traffic light skeleton */}
      <section className="bg-white rounded-xl border border-slate-200/80 border-l-[3px] border-l-slate-300 p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex items-start gap-2.5">
          <div className="w-7 h-7 rounded-lg skeleton-shimmer shrink-0" />
          <div className="flex-1 space-y-1.5 pt-0.5">
            <div className="h-3.5 w-28 rounded skeleton-shimmer" />
            <div className="h-2.5 w-52 rounded skeleton-shimmer" />
          </div>
        </div>
      </section>

      {variant === 'full' && (
        <section className="bg-white rounded-xl border border-slate-200/80 p-3 space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between">
            <div className="h-3.5 w-24 rounded skeleton-shimmer" />
            <div className="h-3 w-16 rounded skeleton-shimmer" />
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            <div className="col-span-3 h-7 rounded-md skeleton-shimmer" />
            <div className="col-span-2 h-7 rounded-md skeleton-shimmer" />
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            <div className="col-span-3 h-7 rounded-md skeleton-shimmer" />
            <div className="col-span-2 h-7 rounded-md skeleton-shimmer" />
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <div className="h-7 rounded-md skeleton-shimmer" />
            <div className="h-7 rounded-md skeleton-shimmer" />
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <div className="h-7 rounded-md skeleton-shimmer" />
            <div className="h-7 rounded-md skeleton-shimmer" />
            <div className="h-7 rounded-md skeleton-shimmer" />
          </div>
          <div className="pt-1 border-t border-slate-100 space-y-2">
            <div className="grid grid-cols-3 gap-1.5">
              <div className="h-10 rounded-lg skeleton-shimmer" />
              <div className="h-10 rounded-lg skeleton-shimmer" />
              <div className="h-10 rounded-lg skeleton-shimmer" />
            </div>
            <div className="h-9 rounded-lg skeleton-shimmer" />
          </div>
        </section>
      )}

      {/* Top matches skeleton */}
      <section className="bg-white rounded-xl border border-slate-200/80 p-3 space-y-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex items-center justify-between">
          <div className="h-3.5 w-32 rounded skeleton-shimmer" />
          <div className="h-2.5 w-16 rounded skeleton-shimmer" />
        </div>
        {[0, 1].map((idx) => (
          <div key={idx} className="rounded-lg border border-slate-100 p-2.5 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1.5 flex-1">
                <div className="h-3.5 w-36 rounded skeleton-shimmer" />
                <div className="h-2.5 w-24 rounded skeleton-shimmer" />
              </div>
              <div className="h-5 w-11 rounded-md skeleton-shimmer shrink-0" />
            </div>
            <div className="flex gap-1.5">
              <div className="h-4 w-16 rounded skeleton-shimmer" />
              <div className="h-4 w-14 rounded skeleton-shimmer" />
            </div>
            <div className="h-7 w-full rounded-md skeleton-shimmer" />
          </div>
        ))}
      </section>
    </div>
  );
}
