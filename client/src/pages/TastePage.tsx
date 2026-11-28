/**
 * Taste Profile: what LumaAI has learned from accepted / rejected / modified
 * AI suggestions. Users can inspect, pause, reset, export, import or delete it.
 * The profile lives only in this browser (IndexedDB settings table).
 */
import { useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import { Download, Trash2, RotateCcw, Upload, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { useTaste } from "@/core/ai/assist";
import { getSliderBias, tasteSummary, deserializeTaste, serializeTaste, emptyTasteModel } from "@/core/ai/taste";
import { db, setSetting } from "@/core/db/db";

const SOURCE_LABEL: Record<string, string> = {
  "auto-enhance": "Auto enhance",
  preset: "Preset",
  "nl-edit": "Text edit",
  "style-match": "Style match",
  recommendation: "Recommendation",
};

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-md border border-border bg-panel p-3">
      <div className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">{label}</div>
      <div className="mt-1 font-mono text-xl tabular-nums">{value}</div>
      {hint && <div className="mt-0.5 text-[11px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

function BiasBar({ name, value }: { name: string; value: number }) {
  const max = Math.max(0.05, Math.abs(value));
  const pct = Math.min(1, Math.abs(value) / Math.max(max, 30)) * 50;
  return (
    <div className="grid grid-cols-[140px_1fr_64px] items-center gap-3 py-1 text-[12px]">
      <span className="truncate text-muted-foreground">{name}</span>
      <div className="relative h-1.5 rounded bg-secondary">
        <span className="absolute left-1/2 top-[-3px] h-3 w-px bg-border" />
        <span className="absolute top-0 h-1.5 rounded bg-primary" style={value >= 0 ? { left: "50%", width: `${pct}%` } : { right: "50%", width: `${pct}%` }} />
      </div>
      <span className="text-right font-mono tabular-nums">
        {value >= 0 ? "+" : ""}
        {value.toFixed(2)}
      </span>
    </div>
  );
}

export default function TastePage() {
  const taste = useTaste();
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    void taste.load();
  }, [taste]);
  const m = taste.model;
  const bias = useMemo(() => Object.entries(getSliderBias(m)).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])), [m]);
  const cats = useMemo(() => Object.entries(m.categoryAffinity).sort((a, b) => b[1] - a[1]), [m]);
  const presets = useMemo(() => Object.entries(m.presetAffinity).sort((a, b) => b[1] - a[1]).slice(0, 10), [m]);
  const total = m.acceptRate.accepted + m.acceptRate.rejected + m.acceptRate.modified;

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ format: "lumaai-taste", version: 1, model: JSON.parse(serializeTaste(m)), events: taste.events }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `lumaai-taste-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const importJson = async (f: File) => {
    try {
      const data = JSON.parse(await f.text()) as { model?: unknown; events?: unknown };
      const model = deserializeTaste(data.model ?? data);
      if (model.acceptRate.accepted + model.acceptRate.rejected + model.acceptRate.modified === 0 && !Object.keys(model.sliderBias).length) {
        throw new Error("file contains no taste data");
      }
      const events = Array.isArray(data.events) ? (data.events as typeof taste.events).slice(-500) : [];
      useTaste.setState({ model, events });
      await setSetting("taste.model", serializeTaste(model));
      await setSetting("taste.events", events);
      toast.success("Taste profile imported");
    } catch (e) {
      toast.error(`Import failed: ${e instanceof Error ? e.message : "invalid file"}`);
    }
  };
  const deleteAll = async () => {
    await db.settings.bulkDelete(["taste.model", "taste.events", "taste.enabled"]);
    useTaste.setState({ model: emptyTasteModel(), events: [], enabled: false });
    await setSetting("taste.enabled", false);
    toast.success("Taste profile deleted and learning turned off");
  };

  return (
    <div className="h-full overflow-y-auto" data-testid="taste-page">
      <div className="mx-auto max-w-4xl px-6 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-primary">Personalisation</div>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">Taste profile</h1>
            <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-muted-foreground">
              LumaAI learns how you react to its suggestions — which presets you keep, how far you dial the amount, and which sliders you nudge afterwards — and biases future suggestions accordingly. It never leaves this device.
            </p>
          </div>
          <label className="flex items-center gap-2 text-[12px]">
            <Switch checked={taste.enabled} onCheckedChange={v => void taste.setEnabled(v)} data-testid="taste-enabled" />
            Learn from my edits
          </label>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Accepted" value={m.acceptRate.accepted} hint={total ? `${Math.round((m.acceptRate.accepted / total) * 100)}% of ${total}` : "no decisions yet"} />
          <Stat label="Rejected" value={m.acceptRate.rejected} />
          <Stat label="Modified" value={m.acceptRate.modified} hint="accepted, then adjusted" />
          <Stat label="Preferred amount" value={m.amountPreference.n ? `${Math.round(m.amountPreference.mean * 100)}%` : "—"} hint={`${m.amountPreference.n} samples`} />
        </div>

        <div className="mt-6 grid gap-6 md:grid-cols-2">
          <section className="rounded-md border border-border bg-panel p-4">
            <h2 className="text-[13px] font-medium">Slider tendencies</h2>
            <p className="mb-2 text-[11px] text-muted-foreground">How you adjust after accepting a suggestion (shown after 2+ observations).</p>
            {bias.length ? bias.slice(0, 12).map(([k, v]) => <BiasBar key={k} name={k} value={v} />) : <p className="py-4 text-[12px] text-muted-foreground">Not enough data yet.</p>}
          </section>
          <section className="rounded-md border border-border bg-panel p-4">
            <h2 className="text-[13px] font-medium">Look affinity</h2>
            <p className="mb-2 text-[11px] text-muted-foreground">Preset categories and presets you tend to keep.</p>
            {cats.length ? (
              <div className="flex flex-wrap gap-1.5">
                {cats.map(([k, v]) => (
                  <span key={k} className="rounded border border-border px-2 py-0.5 text-[11px]">
                    {k} <span className={v >= 0 ? "text-primary" : "text-destructive"}>{v >= 0 ? "+" : ""}{v.toFixed(1)}</span>
                  </span>
                ))}
              </div>
            ) : (
              <p className="py-4 text-[12px] text-muted-foreground">No preset decisions yet.</p>
            )}
            {presets.length > 0 && (
              <ul className="mt-3 space-y-0.5 text-[12px]">
                {presets.map(([k, v]) => (
                  <li key={k} className="flex justify-between">
                    <span className="truncate text-muted-foreground">{k}</span>
                    <span className="font-mono">{v.toFixed(2)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <section className="mt-6 rounded-md border border-border bg-panel p-4">
          <h2 className="text-[13px] font-medium">Summary</h2>
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[12px] text-muted-foreground">
            {tasteSummary(m).map(l => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </section>

        <section className="mt-6 rounded-md border border-border bg-panel p-4">
          <h2 className="text-[13px] font-medium">Recent decisions</h2>
          {taste.events.length ? (
            <table className="mt-2 w-full text-[12px]">
              <thead className="text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="py-1 font-normal">When</th>
                  <th className="font-normal">Source</th>
                  <th className="font-normal">Outcome</th>
                  <th className="font-normal">Detail</th>
                </tr>
              </thead>
              <tbody>
                {[...taste.events].reverse().slice(0, 40).map((e, i) => (
                  <tr key={`${e.t}-${i}`} className="border-t border-border/60">
                    <td className="py-1 font-mono text-muted-foreground">{new Date(e.t).toLocaleString()}</td>
                    <td>{SOURCE_LABEL[e.source] ?? e.source}</td>
                    <td className={e.kind === "reject" ? "text-destructive" : e.kind === "accept" ? "text-primary" : ""}>{e.kind}</td>
                    <td className="truncate text-muted-foreground">
                      {[e.presetId, e.category, e.amount !== undefined ? `${Math.round(e.amount * 100)}%` : null].filter(Boolean).join(" · ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="py-4 text-[12px] text-muted-foreground">Accept or reject an AI suggestion in Develop to start building your profile.</p>
          )}
        </section>

        <div className="mt-6 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" onClick={exportJson} className="gap-1.5" data-testid="taste-export">
            <Download className="size-3.5" /> Export JSON
          </Button>
          <Button size="sm" variant="secondary" onClick={() => fileRef.current?.click()} className="gap-1.5">
            <Upload className="size-3.5" /> Import
          </Button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={e => e.target.files?.[0] && void importJson(e.target.files[0])} />
          <Button size="sm" variant="secondary" onClick={() => void taste.reset().then(() => toast.success("Taste profile reset"))} className="gap-1.5" data-testid="taste-reset">
            <RotateCcw className="size-3.5" /> Reset
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button size="sm" variant="ghost" className="gap-1.5 text-destructive hover:text-destructive">
                <Trash2 className="size-3.5" /> Delete profile
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete taste profile?</AlertDialogTitle>
                <AlertDialogDescription>All learned preferences and the decision log are erased from this browser and learning is switched off. Your photos and edits are not affected.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={() => void deleteAll()}>Delete</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <span className="ml-auto flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <ShieldCheck className="size-3.5 text-primary" /> Stored locally only
          </span>
        </div>
      </div>
    </div>
  );
}
