import { useCallback, useMemo, useRef, useState } from "react";
import { Check, Play, RotateCcw, Sparkles, X } from "lucide-react";
import { db, type PhotoRecord } from "@/core/db/db";
import { bitmapPixels } from "@/core/decode/decode";
import { useLibrary, thumbUrl, visiblePhotos } from "@/core/store/library";
import {
  frameDescriptor,
  groupBursts,
  pickBest,
  scoreFrame,
  type FrameScore,
} from "@/core/ai/culling";
import { toast } from "sonner";

type ScoreRow = FrameScore & { hash: string; signature: number[] };

export function CullView() {
  const photos = useLibrary(s => s.photos);
  const filters = useLibrary(s => s.filters);
  const sort = useLibrary(s => s.sort);
  const collections = useLibrary(s => s.collections);
  const expandedStacks = useLibrary(s => s.expandedStacks);
  const selection = useLibrary(s => s.selection);
  const updatePhotos = useLibrary(s => s.updatePhotos);
  const setFlag = useLibrary(s => s.setFlag);
  const cancelRef = useRef(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [scores, setScores] = useState<Record<string, ScoreRow>>({});

  const candidates = useMemo(() => {
    const visible = visiblePhotos({ photos, filters, sort, collections, expandedStacks });
    const chosen = selection.length ? selection : visible.map(photo => photo.id);
    const chosenSet = new Set(chosen);
    return visible.filter(photo => chosenSet.has(photo.id));
  }, [photos, filters, sort, collections, expandedStacks, selection]);

  const run = useCallback(async () => {
    if (running || candidates.length === 0) return;
    cancelRef.current = false;
    setRunning(true);
    setProgress(0);
    const next: Record<string, ScoreRow> = {};
    try {
      for (let index = 0; index < candidates.length; index++) {
        if (cancelRef.current) break;
        const photo = candidates[index];
        const source =
          (await db.proxies.get(photo.hash))?.blob ??
          (await db.thumbs.get(`base:${photo.hash}`))?.blob ??
          (await db.thumbs.get(photo.id))?.blob;
        if (!source) continue;
        const bitmap = await createImageBitmap(source);
        try {
          const pixels = bitmapPixels(bitmap, 640);
          const score = scoreFrame(pixels.data, pixels.width, pixels.height);
          const descriptor = frameDescriptor(pixels.data, pixels.width, pixels.height);
          next[photo.id] = { ...score, hash: descriptor.hash, signature: descriptor.signature };
        } finally {
          bitmap.close();
        }
        setScores({ ...next });
        setProgress((index + 1) / candidates.length);
        await new Promise<void>(resolve => window.setTimeout(resolve, 0));
      }
      const patches = Object.entries(next).map(([id, score]) => ({
        id,
        cull: {
          sharpness: score.sharpness,
          exposure: score.exposureScore,
          motion: score.motionBlur,
          overall: score.overall,
          issues: score.issues,
          hash: score.hash,
          signature: score.signature,
        },
      }));
      for (const patch of patches) await updatePhotos([patch.id], { cull: patch.cull });
      if (!cancelRef.current)
        toast.success(
          `Scored ${Object.keys(next).length} frame${Object.keys(next).length === 1 ? "" : "s"}`
        );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Cull analysis failed");
    } finally {
      setRunning(false);
    }
  }, [candidates, running, updatePhotos]);

  const groups = useMemo(
    () =>
      groupBursts(
        candidates.map(photo => {
          const score = scores[photo.id] ?? photo.cull;
          return {
            id: photo.id,
            time: photo.captureTime,
            hash: score?.hash ?? photo.hash,
            signature: score?.signature ?? [],
          };
        }),
        { includeSingletons: true }
      ),
    [candidates, scores]
  );

  const chooseBest = async (group: string[]) => {
    const best = pickBest(scores, group);
    await setFlag([best], "pick");
    await setFlag(
      group.filter(id => id !== best),
      "reject"
    );
    toast.success("Best frame picked; remaining frames rejected");
  };

  return (
    <section
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas"
      aria-label="Cull view"
    >
      <header className="flex items-center justify-between border-b border-border bg-panel px-3 py-2">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wide">Cull assistant</h2>
          <p className="text-[11px] text-muted-foreground">
            {selection.length ? `${selection.length} selected` : `${candidates.length} visible`} ·
            burst-aware sharpness and exposure scoring
          </p>
        </div>
        <div className="flex items-center gap-2">
          {running && (
            <div className="h-1.5 w-28 overflow-hidden rounded bg-muted">
              <div
                className="h-full bg-primary transition-[width]"
                style={{ width: `${progress * 100}%` }}
              />
            </div>
          )}
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded bg-primary px-2.5 py-1.5 text-xs text-primary-foreground disabled:opacity-50"
            onClick={() => void run()}
            disabled={running || candidates.length === 0}
          >
            <Play className="size-3.5" /> {running ? "Scoring…" : "Run cull"}
          </button>
          {running && (
            <button
              type="button"
              className="rounded border border-border px-2 py-1.5 text-xs hover:bg-accent"
              onClick={() => {
                cancelRef.current = true;
              }}
            >
              Cancel
            </button>
          )}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {groups.length === 0 ? (
          <div className="grid h-full place-items-center text-sm text-muted-foreground">
            Select photos or run cull on the visible set.
          </div>
        ) : (
          <div className="space-y-4">
            {groups.map((group, groupIndex) => (
              <BurstGroup
                key={`${groupIndex}-${group[0]}`}
                group={group}
                photos={candidates}
                scores={scores}
                onChoose={() => void chooseBest(group)}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function BurstGroup({
  group,
  photos,
  scores,
  onChoose,
}: {
  group: string[];
  photos: PhotoRecord[];
  scores: Record<string, ScoreRow>;
  onChoose: () => void;
}) {
  const byId = new Map(photos.map(photo => [photo.id, photo]));
  const best = Object.keys(scores).length ? pickBest(scores, group) : null;
  return (
    <article className="rounded border border-border bg-panel p-2">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2 text-[11px] font-medium">
          <Sparkles className="size-3.5 text-primary" /> Burst · {group.length} frames{" "}
          {best && <span className="text-primary">Recommended: {byId.get(best)?.fileName}</span>}
        </div>
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px] hover:bg-accent"
          onClick={onChoose}
          disabled={!best}
        >
          <Check className="size-3" /> Pick best, reject rest
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
        {group.map(id => {
          const photo = byId.get(id);
          if (!photo) return null;
          return <CullFrame key={id} photo={photo} score={scores[id]} recommended={id === best} />;
        })}
      </div>
    </article>
  );
}

function CullFrame({
  photo,
  score,
  recommended,
}: {
  photo: PhotoRecord;
  score?: ScoreRow;
  recommended: boolean;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const version = useLibrary(s => s.thumbVersion[photo.id] ?? 0);
  useState(() => {
    void thumbUrl(photo, version).then(setUrl);
  });
  return (
    <div
      className={`overflow-hidden rounded border ${recommended ? "border-primary ring-1 ring-primary" : "border-border"}`}
    >
      <div className="relative aspect-[4/3] bg-panel-2">
        {url ? (
          <img src={url} alt={photo.fileName} className="h-full w-full object-cover" />
        ) : (
          <div className="h-full w-full animate-pulse bg-muted" />
        )}
        {recommended && (
          <span className="absolute left-1 top-1 rounded bg-primary px-1 text-[9px] text-primary-foreground">
            BEST
          </span>
        )}
        {photo.flag === "reject" && <X className="absolute right-1 top-1 size-4 text-red-300" />}
      </div>
      <div className="space-y-0.5 px-1.5 py-1 text-[10px]">
        <div className="truncate" title={photo.fileName}>
          {photo.fileName}
        </div>
        {score ? (
          <div className="font-mono text-muted-foreground">
            sharp {Math.round(score.sharpness * 100)} · exp {Math.round(score.exposureScore * 100)}{" "}
            · blur {Math.round(score.motionBlur * 100)}
          </div>
        ) : (
          <div className="flex items-center gap-1 text-muted-foreground">
            <RotateCcw className="size-3" /> not scored
          </div>
        )}
      </div>
    </div>
  );
}
