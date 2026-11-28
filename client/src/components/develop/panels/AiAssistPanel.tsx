/**
 * AI Assist: auto enhance, smart preset recommendations, natural-language
 * edits (cloud LLM with local fallback), style match and the ghost-edit
 * review card (accept / reject / amount / why / diff). AI never commits
 * without the user accepting.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  Loader2,
  Sparkles,
  Wand2,
  X,
  Send,
  Palette,
  RefreshCw,
  CloudOff,
} from "lucide-react";
import { GROUP_LABELS, type EditGroup } from "@shared/editSchema";
import { validateSuggestion } from "@shared/aiContract";
import { PanelSection } from "@/components/luma/PanelSection";
import { ParamSlider } from "@/components/luma/ParamSlider";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ghostDiff, useDevelop } from "@/core/store/develop";
import { useLibrary } from "@/core/store/library";
import { applyPreset } from "@/core/presets/applyPreset";
import {
  buildAiRequest,
  ghostForPreset,
  ghostForSuggestion,
  localPromptSuggestion,
  recommendPresets,
  runAutoEnhance,
  styleMatchFrom,
  userPresets,
  type Recommendation,
} from "@/core/ai/assist";
import type { SceneResult } from "@/core/ai/labels";

const EXAMPLES = [
  "Warm golden-hour look",
  "Moody and darker, keep skin natural",
  "Bright and airy",
  "Make the sky pop",
];

function fmtVal(v: number | string | boolean | null): string {
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(2);
  return String(v);
}

export function GhostCard() {
  const ghost = useDevelop(s => s.ghost);
  const diff = useMemo(() => (ghost ? ghostDiff(ghost).slice(0, 24) : []), [ghost]);
  if (!ghost) return null;
  const st = useDevelop.getState();
  return (
    <div
      className="mx-2 mb-2 rounded-md border border-primary/50 bg-primary/5 p-2.5"
      data-testid="ghost-card"
      role="region"
      aria-label="AI suggestion review"
    >
      <div className="flex items-center gap-1.5 text-[12px] font-medium">
        <Sparkles className="size-3.5 text-primary" />
        <span className="truncate">{ghost.label}</span>
        <span className="ml-auto font-mono text-[10px] text-muted-foreground">
          {Math.round(ghost.confidence * 100)}% conf.
        </span>
      </div>
      <div className="mt-1 h-1 overflow-hidden rounded bg-secondary">
        <div
          className="h-full bg-primary"
          style={{ width: `${Math.round(ghost.confidence * 100)}%` }}
        />
      </div>
      {ghost.summary && (
        <p className="mt-2 text-[11px] leading-snug text-muted-foreground">{ghost.summary}</p>
      )}
      {ghost.why.length > 0 && (
        <ul className="mt-2 space-y-1">
          {ghost.why.map((w, i) => (
            <li key={i} className="text-[11px] leading-snug">
              <span className="mr-1 rounded bg-secondary px-1 py-px text-[9px] uppercase tracking-wide text-muted-foreground">
                {GROUP_LABELS[w.group as EditGroup] ?? w.group}
              </span>
              {w.why}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2">
        <ParamSlider
          label="Amount"
          value={Math.round(ghost.amount * 100)}
          min={0}
          max={200}
          def={100}
          onChange={v => st.setGhostAmount(v / 100)}
          onCommit={() => undefined}
          format={v => `${v}%`}
          centered={false}
        />
      </div>
      {diff.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer text-[11px] text-muted-foreground hover:text-foreground">
            {diff.length} changed values
          </summary>
          <div className="mt-1 max-h-36 overflow-auto rounded bg-background/40 p-1 font-mono text-[10px]">
            {diff.map(d => (
              <div key={d.path} className="flex justify-between gap-2">
                <span className="truncate text-muted-foreground">{d.path}</span>
                <span>
                  {fmtVal(d.from)} → <span className="text-primary">{fmtVal(d.to)}</span>
                </span>
              </div>
            ))}
          </div>
        </details>
      )}
      {ghost.model && (
        <div className="mt-1 text-[10px] text-muted-foreground">model: {ghost.model}</div>
      )}
      <div className="mt-2 flex gap-1.5">
        <Button
          size="sm"
          className="h-7 flex-1"
          onClick={() => st.acceptGhost()}
          data-testid="ghost-accept"
        >
          <Check className="size-3.5" /> Accept
        </Button>
        <Button
          size="sm"
          variant="secondary"
          className="h-7 flex-1"
          onClick={() => st.rejectGhost()}
          data-testid="ghost-reject"
        >
          <X className="size-3.5" /> Reject
        </Button>
      </div>
    </div>
  );
}

export function AiAssistPanel() {
  const photoId = useDevelop(s => s.photoId);
  const ghost = useDevelop(s => s.ghost);
  const photos = useLibrary(s => s.photos);
  const [recs, setRecs] = useState<Recommendation[] | null>(null);
  const [scene, setScene] = useState<SceneResult | null>(null);
  const [recLoading, setRecLoading] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [refId, setRefId] = useState<string>("");
  const [styleBusy, setStyleBusy] = useState(false);
  const status = trpc.ai.status.useQuery(undefined, { staleTime: 60_000, retry: 1 });
  const suggest = trpc.ai.suggest.useMutation();

  const analyze = async () => {
    const forPhoto = useDevelop.getState().photoId;
    setRecLoading(true);
    try {
      const res = await recommendPresets(await userPresets());
      // the user may have moved to another photo while we were analysing
      if (useDevelop.getState().photoId !== forPhoto) return;
      if (res) {
        setRecs(res.items);
        setScene(res.scene);
      }
    } catch (e) {
      console.warn(e);
      toast.error("Could not analyse this photo");
    } finally {
      setRecLoading(false);
    }
  };

  useEffect(() => {
    setRecs(null);
    setScene(null);
    if (!photoId) return;
    const t = setTimeout(() => void analyze(), 1600);
    return () => clearTimeout(t);
  }, [photoId]);

  const auto = () => {
    const g = runAutoEnhance();
    if (!g) toast.error("Photo not ready yet");
    else useDevelop.getState().setGhost(g);
  };

  const sendPrompt = async () => {
    const text = prompt.trim();
    if (text.length < 2) return;
    const req = await buildAiRequest(text, scene ?? undefined);
    if (!req) return;
    const offline = !navigator.onLine || status.data?.available === false;
    if (!offline) {
      try {
        const res = await suggest.mutateAsync(req);
        const v = validateSuggestion(res.suggestion);
        if (!v.ok) throw new Error(v.error);
        useDevelop.getState().setGhost(ghostForSuggestion(text, v.value, res.model));
        return;
      } catch (e) {
        const msg = e instanceof Error ? e.message : "AI request failed";
        toast.warning(`Cloud AI unavailable (${msg.slice(0, 80)}). Using the offline interpreter.`);
      }
    }
    const local = localPromptSuggestion(text);
    if (!local) {
      toast.error(
        "The offline interpreter did not understand that. Try words like warmer, brighter, moody, vivid."
      );
      return;
    }
    useDevelop.getState().setGhost(ghostForSuggestion(text, local, "offline-rules"));
  };

  const runStyle = async () => {
    const ref = photos.find(p => p.id === refId);
    if (!ref) return;
    setStyleBusy(true);
    try {
      const g = await styleMatchFrom(ref);
      if (g) useDevelop.getState().setGhost(g);
    } catch (e) {
      console.warn(e);
      toast.error("Style match failed");
    } finally {
      setStyleBusy(false);
    }
  };

  const refs = photos.filter(p => p.id !== photoId).slice(0, 300);
  const busy = suggest.isPending;

  return (
    <PanelSection
      id="ai"
      title="AI Assist"
      actions={<Sparkles className="mr-1 size-3 text-primary" />}
    >
      <div className="-mx-3">
        <GhostCard />
      </div>
      <Button
        size="sm"
        className="h-7 w-full justify-start gap-2"
        variant="secondary"
        onClick={auto}
        disabled={!!ghost}
        data-testid="auto-enhance"
      >
        <Wand2 className="size-3.5 text-primary" /> Auto enhance
      </Button>

      <div className="mt-3 flex items-center justify-between">
        <span className="text-[11px] text-muted-foreground">
          For you
          {scene
            ? ` · ${scene.topScene}, ${scene.topLighting}${scene.method === "ml" ? "" : " (rules)"}`
            : ""}
        </span>
        <button
          className="rounded p-0.5 text-muted-foreground hover:text-foreground"
          onClick={() => void analyze()}
          aria-label="Re-analyse"
          title="Re-analyse"
        >
          <RefreshCw className={cn("size-3", recLoading && "animate-spin")} />
        </button>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1" data-testid="recommendations">
        {recLoading &&
          !recs &&
          [0, 1, 2, 3, 4, 5].map(i => (
            <div key={i} className="h-6 w-20 animate-pulse rounded-full bg-secondary" />
          ))}
        {recs?.map(r => (
          <button
            key={r.preset.id}
            className="rounded-full border border-border bg-panel-2 px-2 py-0.5 text-[11px] hover:border-primary hover:text-primary disabled:opacity-40"
            title={`${r.reason}\n${r.tuneReason}`}
            disabled={!!ghost}
            onMouseEnter={() =>
              useDevelop
                .getState()
                .setPreview(applyPreset(useDevelop.getState().stack, r.preset, r.amount))
            }
            onMouseLeave={() => useDevelop.getState().setPreview(null)}
            onFocus={() =>
              useDevelop
                .getState()
                .setPreview(applyPreset(useDevelop.getState().stack, r.preset, r.amount))
            }
            onBlur={() => useDevelop.getState().setPreview(null)}
            onClick={() => {
              useDevelop.getState().setPreview(null);
              useDevelop.getState().setGhost(
                ghostForPreset(r.preset, r.amount, "recommend", [
                  { group: "preset", why: r.reason },
                  { group: "amount", why: r.tuneReason },
                ])
              );
            }}
          >
            {r.preset.name}
            <span className="ml-1 font-mono text-[9px] text-muted-foreground">
              {Math.round(r.amount * 100)}%
            </span>
          </button>
        ))}
      </div>

      <div className="mt-3 text-[11px] text-muted-foreground">Describe an edit</div>
      <div className="relative mt-1">
        <Textarea
          value={prompt}
          onChange={e => setPrompt(e.target.value.slice(0, 600))}
          onKeyDown={e => {
            e.stopPropagation();
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void sendPrompt();
            }
          }}
          placeholder="e.g. warmer, lift shadows, keep skin natural"
          className="min-h-[56px] resize-none pr-8 text-[12px]"
          aria-label="Describe an edit"
          data-testid="nl-prompt"
        />
        <button
          className="absolute bottom-1.5 right-1.5 rounded p-1 text-primary hover:bg-accent disabled:opacity-40"
          onClick={() => void sendPrompt()}
          disabled={busy || prompt.trim().length < 2 || !!ghost}
          aria-label="Send edit request"
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
        </button>
      </div>
      <div className="mt-1 flex flex-wrap gap-1">
        {EXAMPLES.map(x => (
          <button
            key={x}
            className="rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
            onClick={() => setPrompt(x)}
          >
            {x}
          </button>
        ))}
      </div>
      <div className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground">
        {status.data?.available ? (
          <>Cloud: {status.data.model} · sends a ≤640px preview + stats only</>
        ) : (
          <>
            <CloudOff className="size-3" /> Offline interpreter
          </>
        )}
      </div>

      <div className="mt-3 text-[11px] text-muted-foreground">Style match</div>
      <div className="mt-1 flex gap-1">
        <Select value={refId} onValueChange={setRefId}>
          <SelectTrigger className="h-7 flex-1 text-[11px]" aria-label="Reference photo">
            <SelectValue placeholder="Reference photo…" />
          </SelectTrigger>
          <SelectContent>
            {refs.map(p => (
              <SelectItem key={p.id} value={p.id} className="text-[11px]">
                {p.fileName}
                {p.copyName ? ` (${p.copyName})` : ""}
                {p.edited ? " · edited" : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          size="sm"
          variant="secondary"
          className="h-7"
          disabled={!refId || styleBusy || !!ghost}
          onClick={() => void runStyle()}
          aria-label="Match style"
        >
          {styleBusy ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Palette className="size-3.5" />
          )}
        </Button>
      </div>
    </PanelSection>
  );
}
