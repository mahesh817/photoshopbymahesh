import { Ban, Check, Download, X } from "lucide-react";
import { useExportQueue } from "@/core/export/queue";
import { Button } from "@/components/ui/button";

export function ExportQueue() {
  const jobs = useExportQueue(s => s.jobs);
  const processing = useExportQueue(s => s.processing);
  const cancel = useExportQueue(s => s.cancel);
  const clearFinished = useExportQueue(s => s.clearFinished);
  if (jobs.length === 0) return null;

  const finished = jobs.filter(
    job => job.status === "done" || job.status === "cancelled" || job.status === "error"
  ).length;
  const overall =
    jobs.length === 0
      ? 0
      : jobs.reduce((sum, job) => sum + (job.status === "done" ? 1 : job.progress), 0) /
        jobs.length;

  return (
    <aside
      className="fixed bottom-3 right-3 z-40 w-[320px] overflow-hidden rounded border border-border bg-panel text-foreground shadow-lg"
      aria-label="Export queue"
    >
      <header className="flex items-center justify-between border-b border-border px-3 py-2">
        <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
          <Download className="size-3 text-primary" /> Export queue
        </div>
        <div className="flex items-center gap-1">
          <span className="font-mono text-[10px] text-muted-foreground">
            {Math.round(overall * 100)}%
          </span>
          {finished > 0 && !processing && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-6"
              onClick={clearFinished}
              title="Clear finished exports"
              aria-label="Clear finished exports"
            >
              <X className="size-3" />
            </Button>
          )}
        </div>
      </header>
      <div className="max-h-[290px] space-y-2 overflow-y-auto p-2">
        {jobs.map(job => (
          <div key={job.id} className="rounded border border-border/70 bg-panel-2 p-2">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-[11px]" title={job.photoName}>
                {job.fileName || job.photoName}
              </span>
              {job.status === "running" || job.status === "queued" ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="size-5 shrink-0"
                  onClick={() => cancel(job.id)}
                  title="Cancel export"
                  aria-label={`Cancel ${job.photoName}`}
                >
                  <Ban className="size-3" />
                </Button>
              ) : job.status === "done" ? (
                <Check className="size-3 shrink-0 text-primary" aria-label="Export complete" />
              ) : job.status === "cancelled" ? (
                <span className="text-[10px] text-muted-foreground">Cancelled</span>
              ) : (
                <span className="text-[10px] text-destructive">Failed</span>
              )}
            </div>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-secondary">
              <div
                className={`h-full transition-[width] ${job.status === "error" ? "bg-destructive" : job.status === "cancelled" ? "bg-muted-foreground" : "bg-primary"}`}
                style={{ width: `${Math.round(job.progress * 100)}%` }}
              />
            </div>
            {job.error && (
              <p className="mt-1 break-words text-[10px] text-destructive">{job.error}</p>
            )}
          </div>
        ))}
      </div>
      {processing && (
        <div className="border-t border-border px-3 py-1.5 text-[10px] text-muted-foreground">
          Rendering one photo at a time to protect memory.
        </div>
      )}
    </aside>
  );
}
