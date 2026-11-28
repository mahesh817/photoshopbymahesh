import { useEffect, useMemo, useState } from "react";
import { Check, ClipboardPaste, Copy, Layers, RefreshCw } from "lucide-react";
import { EDIT_GROUPS, GROUP_LABELS, mergeGroups, type EditGroup } from "@shared/editSchema";
import { loadEdit, saveStackFor, useDevelop } from "@/core/store/develop";
import { useLibrary } from "@/core/store/library";
import { useUi } from "@/core/store/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";

const DEFAULT_GROUPS: EditGroup[] = [
  "basic",
  "toneCurve",
  "hsl",
  "colorGrading",
  "detail",
  "optics",
  "geometry",
];

export function SyncSettingsDialog() {
  const syncOpen = useUi(s => s.syncOpen);
  const syncIds = useUi(s => s.syncIds);
  const setUi = useUi(s => s.set);
  const activeId = useLibrary(s => s.activeId);
  const byId = useLibrary(s => s.byId);
  const setCopied = useDevelop(s => s.set);
  const copied = useDevelop(s => s.copied);
  const [groups, setGroups] = useState<EditGroup[]>(DEFAULT_GROUPS);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (syncOpen) setGroups(copied?.groups ?? DEFAULT_GROUPS);
  }, [syncOpen, copied]);

  const sourceId = activeId ?? syncIds[0] ?? null;
  const sourceName = sourceId
    ? (byId.get(sourceId)?.fileName ?? "Active photo")
    : "No active photo";
  const targetIds = useMemo(() => syncIds.filter(id => id !== sourceId), [syncIds, sourceId]);

  const toggleGroup = (group: EditGroup) => {
    setGroups(current =>
      current.includes(group) ? current.filter(item => item !== group) : [...current, group]
    );
  };

  const close = () => setUi("syncOpen", false);

  const copy = async () => {
    if (!sourceId || groups.length === 0) return;
    const edit = await loadEdit(sourceId);
    setCopied("copied", { stack: edit.stack, groups });
    toast.success(`Copied ${groups.length} setting groups`);
  };

  const paste = async () => {
    if (!copied || targetIds.length === 0) return;
    setBusy(true);
    try {
      for (const id of targetIds) {
        const current = await loadEdit(id);
        await saveStackFor(
          id,
          mergeGroups(current.stack, copied.stack, groups),
          `Paste settings (${groups.length} groups)`
        );
      }
      toast.success(
        `Pasted settings to ${targetIds.length} photo${targetIds.length === 1 ? "" : "s"}`
      );
      close();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not paste settings");
    } finally {
      setBusy(false);
    }
  };

  const sync = async () => {
    if (!sourceId || targetIds.length === 0 || groups.length === 0) return;
    setBusy(true);
    try {
      const source = await loadEdit(sourceId);
      for (const id of targetIds) {
        const current = await loadEdit(id);
        await saveStackFor(
          id,
          mergeGroups(current.stack, source.stack, groups),
          `Sync settings (${groups.length} groups)`
        );
      }
      toast.success(
        `Synced ${groups.length} groups to ${targetIds.length} photo${targetIds.length === 1 ? "" : "s"}`
      );
      close();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not sync settings");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={syncOpen} onOpenChange={open => setUi("syncOpen", open)}>
      <DialogContent className="max-w-md border-border bg-panel text-foreground">
        <DialogHeader>
          <DialogTitle className="text-sm">Copy &amp; sync settings</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Source: <span className="text-foreground">{sourceName}</span>. Changes are written to
            the catalog and remain non-destructive.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="rounded border border-border bg-panel-2 px-3 py-2 text-[11px] text-muted-foreground">
            {targetIds.length} target{targetIds.length === 1 ? "" : "s"} selected
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {EDIT_GROUPS.map(group => (
              <label
                key={group}
                className="flex items-center gap-2 rounded border border-border/70 px-2 py-1.5 text-xs hover:bg-accent/40"
              >
                <Checkbox
                  checked={groups.includes(group)}
                  onCheckedChange={() => toggleGroup(group)}
                  aria-label={`Include ${GROUP_LABELS[group]}`}
                />
                <span>{GROUP_LABELS[group]}</span>
              </label>
            ))}
          </div>
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          <div className="flex gap-2">
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded border border-border px-2.5 py-1.5 text-xs hover:bg-accent"
              onClick={() => void copy()}
              disabled={!sourceId || busy}
            >
              <Copy className="size-3.5" /> Copy
            </button>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded border border-border px-2.5 py-1.5 text-xs hover:bg-accent"
              onClick={() => void paste()}
              disabled={!copied || targetIds.length === 0 || busy}
            >
              <ClipboardPaste className="size-3.5" /> Paste
            </button>
          </div>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50"
            onClick={() => void sync()}
            disabled={!sourceId || targetIds.length === 0 || groups.length === 0 || busy}
          >
            {busy ? (
              <RefreshCw className="size-3.5 animate-spin" />
            ) : (
              <Layers className="size-3.5" />
            )}
            Sync to selection
          </button>
        </DialogFooter>
        {copied && (
          <div className="flex items-center gap-1 text-[11px] text-primary">
            <Check className="size-3" /> {copied.groups.length} groups ready to paste
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
