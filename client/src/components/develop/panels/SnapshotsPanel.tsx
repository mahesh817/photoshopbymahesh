import { useEffect, useRef, useState } from "react";
import { Camera, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useDevelop } from "@/core/store/develop";
import { db, uid, type SnapshotRecord } from "@/core/db/db";
import { PanelSection } from "@/components/luma/PanelSection";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function SnapshotsPanel() {
  const photoId = useDevelop(s => s.photoId);
  const stack = useDevelop(s => s.stack);
  const [snapshots, setSnapshots] = useState<SnapshotRecord[]>([]);
  const [newName, setNewName] = useState("");
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reload = () => {
    if (!photoId) {
      setSnapshots([]);
      return;
    }
    void db.snapshots
      .where("photoId")
      .equals(photoId)
      .sortBy("at")
      .then(items => setSnapshots(items.reverse()));
  };
  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload is recreated each render; photoId is the real trigger
  }, [photoId]);
  useEffect(
    () => () => {
      if (previewTimer.current) clearTimeout(previewTimer.current);
      useDevelop.getState().setPreview(null);
    },
    []
  );

  const create = async () => {
    if (!photoId || !newName.trim()) return;
    await db.snapshots.put({
      id: uid("snapshot_"),
      photoId,
      name: newName.trim(),
      stack,
      at: Date.now(),
    });
    setNewName("");
    reload();
    toast.success("Snapshot saved");
  };
  const preview = (snapshot: SnapshotRecord) => {
    if (previewTimer.current) clearTimeout(previewTimer.current);
    previewTimer.current = setTimeout(() => useDevelop.getState().setPreview(snapshot.stack), 60);
  };
  const restore = (snapshot: SnapshotRecord) => {
    useDevelop.getState().setPreview(null);
    useDevelop.getState().apply(snapshot.stack, `Snapshot: ${snapshot.name}`);
  };
  const rename = async (snapshot: SnapshotRecord) => {
    const name = window.prompt("Rename snapshot", snapshot.name)?.trim();
    if (name) {
      await db.snapshots.update(snapshot.id, { name });
      reload();
    }
  };

  return (
    <PanelSection
      id="develop-snapshots"
      title="Snapshots"
      defaultOpen={false}
      actions={<Camera className="size-3 text-muted-foreground" />}
    >
      <div className="grid gap-2">
        <div className="flex gap-1">
          <Input
            className="h-7 text-[11px]"
            placeholder="New snapshot name"
            value={newName}
            onChange={e => setNewName(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter") void create();
            }}
          />
          <Button
            size="sm"
            className="h-7 shrink-0 text-[11px]"
            onClick={() => {
              void create();
            }}
            disabled={!photoId || !newName.trim()}
          >
            New
          </Button>
        </div>
        {!photoId ? (
          <p className="text-[11px] text-muted-foreground">Open a photo to use snapshots.</p>
        ) : snapshots.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">No snapshots for this photo.</p>
        ) : (
          <div className="grid gap-0.5">
            {snapshots.map(snapshot => (
              <div
                key={snapshot.id}
                className="group flex items-center gap-1 rounded px-1.5 py-1 hover:bg-accent"
                onMouseEnter={() => preview(snapshot)}
                onMouseLeave={() => {
                  if (previewTimer.current) clearTimeout(previewTimer.current);
                  useDevelop.getState().setPreview(null);
                }}
              >
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate text-left text-[11px]"
                  onClick={() => restore(snapshot)}
                >
                  {snapshot.name}
                </button>
                <span className="font-mono text-[9px] text-muted-foreground">
                  {new Date(snapshot.at).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })}
                </span>
                <button
                  type="button"
                  className="hidden rounded p-0.5 text-muted-foreground group-hover:block hover:text-foreground"
                  onClick={() => {
                    void rename(snapshot);
                  }}
                  title="Rename"
                  aria-label={`Rename ${snapshot.name}`}
                >
                  <Pencil className="size-3" />
                </button>
                <button
                  type="button"
                  className="hidden rounded p-0.5 text-muted-foreground group-hover:block hover:text-destructive"
                  onClick={() => {
                    void db.snapshots.delete(snapshot.id).then(reload);
                  }}
                  title="Delete"
                  aria-label={`Delete ${snapshot.name}`}
                >
                  <Trash2 className="size-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </PanelSection>
  );
}
