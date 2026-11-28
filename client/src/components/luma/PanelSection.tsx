/**
 * Collapsible panel section with persisted open state, an optional
 * "group enabled / reset" affordance and an edited-indicator dot.
 */
import { useEffect, useState, type ReactNode } from "react";
import { ChevronRight, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";

const KEY = "luma.panels.open";
function readOpen(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, boolean>;
  } catch {
    return {};
  }
}

export interface PanelSectionProps {
  id: string;
  title: string;
  children: ReactNode;
  defaultOpen?: boolean;
  /** shows a small amber dot when the group differs from defaults */
  edited?: boolean;
  onReset?: () => void;
  /** extra controls shown at the right of the header */
  actions?: ReactNode;
  className?: string;
}

export function PanelSection({ id, title, children, defaultOpen = true, edited, onReset, actions, className }: PanelSectionProps) {
  const [open, setOpen] = useState<boolean>(() => readOpen()[id] ?? defaultOpen);
  useEffect(() => {
    const all = readOpen();
    all[id] = open;
    localStorage.setItem(KEY, JSON.stringify(all));
  }, [id, open]);

  return (
    <section className={cn("border-b border-border/70", className)} data-panel={id}>
      <header className="flex h-8 items-center gap-1 px-2">
        <button
          type="button"
          className="flex flex-1 items-center gap-1.5 text-left text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground hover:text-foreground"
          onClick={() => setOpen(o => !o)}
          aria-expanded={open}
        >
          <ChevronRight className={cn("size-3 transition-transform", open && "rotate-90")} />
          {title}
          {edited && <span className="ml-1 size-1.5 rounded-full bg-primary" aria-label="edited" />}
        </button>
        {actions}
        {onReset && (
          <button
            type="button"
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30"
            onClick={onReset}
            disabled={!edited}
            title={`Reset ${title}`}
            aria-label={`Reset ${title}`}
          >
            <RotateCcw className="size-3" />
          </button>
        )}
      </header>
      {open && <div className="px-3 pb-3 pt-0.5">{children}</div>}
    </section>
  );
}
