import { ChevronLeft, ChevronRight, History as HistoryIcon } from "lucide-react";
import { useDevelop } from "@/core/store/develop";
import { PanelSection } from "@/components/luma/PanelSection";
import { Button } from "@/components/ui/button";

function relativeTime(timestamp: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 5) return "now";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

export function HistoryPanel() {
  const history = useDevelop(s => s.history);
  const historyVersion = useDevelop(s => s.historyVersion);
  const undo = useDevelop(s => s.undo);
  const redo = useDevelop(s => s.redo);
  const jumpTo = useDevelop(s => s.jumpTo);
  const entries = [...history.entries].map((entry, index) => ({ entry, index })).reverse();

  return (
    <PanelSection
      id="develop-history"
      title="History"
      defaultOpen={false}
      actions={
        <div className="flex items-center gap-0.5" data-history-version={historyVersion}>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-6"
            onClick={undo}
            disabled={history.index <= 0}
            title="Undo"
            aria-label="Undo"
          >
            <ChevronLeft className="size-3" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-6"
            onClick={redo}
            disabled={history.index >= history.entries.length - 1}
            title="Redo"
            aria-label="Redo"
          >
            <ChevronRight className="size-3" />
          </Button>
        </div>
      }
    >
      <div className="grid gap-1">
        {entries.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">No history yet.</p>
        ) : (
          <div className="grid gap-0.5">
            {entries.map(({ entry, index }) => {
              const current = index === history.index;
              const future = index > history.index;
              return (
                <button
                  type="button"
                  key={`${entry.at}-${index}`}
                  className={`flex items-center gap-2 rounded px-1.5 py-1 text-left text-[11px] ${current ? "bg-primary/15 text-primary" : future ? "text-muted-foreground/45" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}
                  onClick={() => jumpTo(index)}
                  onMouseEnter={() => useDevelop.getState().setPreview(entry.stack)}
                  onMouseLeave={() => useDevelop.getState().setPreview(null)}
                >
                  <HistoryIcon className="size-3 shrink-0 opacity-60" />
                  <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                  {entry.ai && (
                    <span className="rounded bg-amber-500/20 px-1 py-px text-[9px] font-medium text-amber-400">
                      AI
                    </span>
                  )}
                  <span className="shrink-0 font-mono text-[9px] opacity-60">
                    {relativeTime(entry.at)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </PanelSection>
  );
}
