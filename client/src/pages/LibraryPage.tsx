import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useLocation } from "wouter";
import {
  Archive,
  ArrowDownAZ,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  Cloud,
  Download,
  Edit3,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Info,
  Plus,
  Search,
  Star,
  Trash2,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { BUILTIN_PRESETS } from "@/core/presets/builtins";
import { applyPreset } from "@/core/presets/applyPreset";
import { isSupportedName, RAW_EXTENSIONS, IMAGE_EXTENSIONS } from "@/core/decode/decode";
import {
  requestPersistence,
  storageEstimate,
  type ColorLabel,
  type Flag,
  type PhotoRecord,
  type SmartRule,
} from "@/core/db/db";
import { exportCatalog, importCatalog, matchCollection, matchRule } from "@/core/db/catalog";
import { downloadBlob } from "@/core/export/zip";
import { loadEdit, saveStackFor, useDevelop } from "@/core/store/develop";
import { mergeGroups } from "@shared/editSchema";
import {
  useLibrary,
  thumbUrl,
  visiblePhotos,
  type Filters,
  type LibraryView,
  type SortKey,
} from "@/core/store/library";
import { useUi } from "@/core/store/ui";
import { Filmstrip } from "@/components/library/Filmstrip";
import { CullView } from "@/components/library/CullView";
import { SyncSettingsDialog } from "@/components/library/SyncSettingsDialog";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";

const RAW_ACCEPT = RAW_EXTENSIONS.map(ext => `.${ext}`).join(",");
const IMAGE_ACCEPT = IMAGE_EXTENSIONS.map(ext => `.${ext}`).join(",");
const ACCEPT = `${IMAGE_ACCEPT},${RAW_ACCEPT}`;
const LABEL_COLORS: Exclude<ColorLabel, null>[] = ["red", "yellow", "green", "blue", "purple"];
const LABEL_STYLES: Record<Exclude<ColorLabel, null>, string> = {
  red: "bg-red-400",
  yellow: "bg-yellow-300",
  green: "bg-green-400",
  blue: "bg-blue-400",
  purple: "bg-purple-400",
};

type Entry = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (callback: (file: File) => void) => void;
  createReader?: () => {
    readEntries: (
      callback: (entries: Entry[]) => void,
      error?: (error: DOMException) => void
    ) => void;
  };
};
type DirectoryPickerHandle = {
  name: string;
  values: () => AsyncIterable<
    DirectoryPickerHandle | { name: string; getFile: () => Promise<File> }
  >;
};

type SmartField = SmartRule["field"];

export default function LibraryPage() {
  const loaded = useLibrary(s => s.loaded);
  const photos = useLibrary(s => s.photos);
  const filters = useLibrary(s => s.filters);
  const sort = useLibrary(s => s.sort);
  const collections = useLibrary(s => s.collections);
  const expandedStacks = useLibrary(s => s.expandedStacks);
  const selection = useLibrary(s => s.selection);
  const activeId = useLibrary(s => s.activeId);
  const view = useLibrary(s => s.view);
  const gridSize = useLibrary(s => s.gridSize);
  const importProgress = useLibrary(s => s.importProgress);
  const importFiles = useLibrary(s => s.importFiles);
  const cancelImport = useLibrary(s => s.cancelImport);
  const filmstripOpen = useUi(s => s.filmstripOpen);
  const select = useLibrary(s => s.select);
  const selectAll = useLibrary(s => s.selectAll);
  const [location, navigate] = useLocation();
  const inputRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [catalogDialog, setCatalogDialog] = useState(false);
  const [smartDialog, setSmartDialog] = useState(false);
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const previousRunning = useRef(false);

  useEffect(() => {
    if (!loaded) void useLibrary.getState().load();
  }, [loaded]);
  useEffect(() => {
    void storageEstimate().then(setStorage);
  }, [photos.length]);
  useEffect(() => {
    if (previousRunning.current && importProgress && !importProgress.running) {
      if (importProgress.failed.length)
        toast.warning(
          `${importProgress.done - importProgress.failed.length} imported, ${importProgress.failed.length} failed`
        );
      else
        toast.success(
          `Imported ${importProgress.done - importProgress.skipped} photo${importProgress.done - importProgress.skipped === 1 ? "" : "s"}`
        );
    }
    previousRunning.current = importProgress?.running ?? false;
  }, [importProgress]);

  const visible = useMemo(
    () => visiblePhotos({ photos, filters, sort, collections, expandedStacks }),
    [photos, filters, sort, collections, expandedStacks]
  );
  const active = activeId ? (useLibrary.getState().byId.get(activeId) ?? null) : null;

  const importDropped = useCallback(
    async (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragging(false);
      const groups = new Map<string, File[]>();
      const addFile = (folder: string, file: File) => {
        const current = groups.get(folder) ?? [];
        current.push(file);
        groups.set(folder, current);
      };
      const items = Array.from(event.dataTransfer.items);
      const walk = async (entry: Entry, folder: string): Promise<void> => {
        if (entry.isFile && entry.file) {
          await new Promise<void>(resolve =>
            entry.file?.(file => {
              if (isSupportedName(file.name)) addFile(folder || "Imported", file);
              resolve();
            })
          );
        } else if (entry.isDirectory && entry.createReader) {
          const reader = entry.createReader();
          const entries = await new Promise<Entry[]>(resolve =>
            reader.readEntries(resolve, () => resolve([]))
          );
          for (const child of entries) await walk(child, folder || entry.name);
        }
      };
      for (const item of items) {
        const entry = (
          item as DataTransferItem & { webkitGetAsEntry?: () => Entry | null }
        ).webkitGetAsEntry?.();
        if (entry) await walk(entry, entry.isDirectory ? entry.name : "Imported");
        else {
          const file = item.getAsFile();
          if (file && isSupportedName(file.name)) addFile("Imported", file);
        }
      }
      for (const [folder, files] of groups) await importFiles(files, folder);
    },
    [importFiles]
  );

  const importPicked = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    const folder =
      files.find(file => file.webkitRelativePath)?.webkitRelativePath.split("/")[0] ?? "Imported";
    if (files.length) await importFiles(files, folder);
    event.target.value = "";
  };

  const importFolder = async () => {
    const picker = (
      window as Window & { showDirectoryPicker?: () => Promise<DirectoryPickerHandle> }
    ).showDirectoryPicker;
    if (picker) {
      try {
        const root = await picker();
        const files: File[] = [];
        const walk = async (dir: DirectoryPickerHandle, path: string): Promise<void> => {
          for await (const handle of dir.values()) {
            if ("getFile" in handle) {
              const file = await handle.getFile();
              if (isSupportedName(file.name)) files.push(file);
            } else await walk(handle, path ? `${path}/${handle.name}` : handle.name);
          }
        };
        await walk(root, root.name);
        if (files.length) await importFiles(files, root.name);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        toast.error(error instanceof Error ? error.message : "Could not read folder");
      }
    } else {
      folderRef.current?.setAttribute("webkitdirectory", "");
      folderRef.current?.click();
    }
  };

  const keyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target.isContentEditable
    )
      return;
    const ids = selection.length ? selection : activeId ? [activeId] : [];
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
      event.preventDefault();
      selectAll();
      return;
    }
    if (event.key === "Enter" && activeId) {
      navigate(`/develop/${activeId}`);
      return;
    }
    if (/^[0-5]$/.test(event.key) && ids.length) {
      void useLibrary.getState().setRating(ids, Number(event.key));
      return;
    }
    if (event.key.toLowerCase() === "p" && ids.length) {
      void useLibrary.getState().setFlag(ids, "pick");
      return;
    }
    if (event.key.toLowerCase() === "x" && ids.length) {
      void useLibrary.getState().setFlag(ids, "reject");
      return;
    }
    if (event.key.toLowerCase() === "u" && ids.length) {
      void useLibrary.getState().setFlag(ids, null);
      return;
    }
    const label: ColorLabel =
      ({ "6": "red", "7": "yellow", "8": "green", "9": "blue" } as Record<string, ColorLabel>)[
        event.key
      ] ?? null;
    if (label && ids.length) {
      void useLibrary.getState().setLabel(ids, label);
      return;
    }
    if (!activeId) return;
    const index = visible.findIndex(photo => photo.id === activeId);
    const next =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? index + 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? index - 1
          : index;
    if (next !== index && next >= 0 && next < visible.length) {
      event.preventDefault();
      select(visible[next].id, event.shiftKey ? "range" : "single");
    }
  };

  return (
    <div
      className="relative flex h-full min-h-0 flex-col bg-canvas text-foreground"
      onDragEnter={event => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragOver={event => event.preventDefault()}
      onDragLeave={event => {
        if (event.currentTarget === event.target) setDragging(false);
      }}
      onDrop={event => void importDropped(event)}
      onKeyDown={keyboard}
      tabIndex={-1}
    >
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        multiple
        className="hidden"
        onChange={importPicked}
      />
      <input ref={folderRef} type="file" multiple className="hidden" onChange={importPicked} />
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-40 grid place-items-center border-2 border-dashed border-primary bg-primary/10 text-lg font-medium text-primary">
          Drop photos or folders to import
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <LibrarySidebar
          storage={storage}
          onImport={() => inputRef.current?.click()}
          onFolder={() => void importFolder()}
          onSmart={() => setSmartDialog(true)}
        />
        <main className="flex min-w-0 flex-1 flex-col">
          <Toolbar
            onImport={() => inputRef.current?.click()}
            onFolder={() => void importFolder()}
          />
          {importProgress && <ImportPopover progress={importProgress} onCancel={cancelImport} />}
          {photos.length === 0 ? (
            <EmptyState onImport={() => inputRef.current?.click()} />
          ) : view === "grid" ? (
            <VirtualGrid
              photos={visible}
              gridSize={gridSize}
              activeId={activeId}
              selection={selection}
              onSelect={select}
              onOpen={id => navigate(`/develop/${id}`)}
            />
          ) : view === "loupe" ? (
            <LoupeView photo={active} photos={visible} />
          ) : view === "compare" ? (
            <CompareView active={active} selection={selection} visible={visible} />
          ) : view === "survey" ? (
            <SurveyView
              photos={selection
                .map(id => useLibrary.getState().byId.get(id))
                .filter((photo): photo is PhotoRecord => !!photo)}
            />
          ) : (
            <CullView />
          )}
          {filmstripOpen && <Filmstrip />}
        </main>
        <MetadataSidebar photo={active} selection={selection} />
      </div>
      <SyncSettingsDialog />
      {catalogDialog && <CatalogDialog onClose={() => setCatalogDialog(false)} />}
      {smartDialog && <SmartCollectionDialog onClose={() => setSmartDialog(false)} />}
      {location === "/library" && null}
    </div>
  );
}

function Toolbar({ onImport, onFolder }: { onImport: () => void; onFolder: () => void }) {
  const filters = useLibrary(s => s.filters);
  const sort = useLibrary(s => s.sort);
  const view = useLibrary(s => s.view);
  const gridSize = useLibrary(s => s.gridSize);
  const setFilters = useLibrary(s => s.setFilters);
  const setSort = useLibrary(s => s.setSort);
  const setView = useLibrary(s => s.setView);
  const setGridSize = useLibrary(s => s.setGridSize);
  const clear = () =>
    setFilters({
      text: "",
      minRating: 0,
      flag: "any",
      label: "any",
      type: "any",
      edited: "any",
      collectionId: null,
      folder: null,
    });
  return (
    <header className="flex flex-wrap items-center gap-2 border-b border-border bg-panel px-3 py-2">
      <div className="flex items-center gap-1">
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground"
          onClick={onImport}
        >
          <Upload className="size-3.5" /> Import
        </button>
        <button
          type="button"
          className="rounded border border-border px-2 py-1.5 text-xs hover:bg-accent"
          onClick={onFolder}
          title="Import folder"
        >
          Folder
        </button>
      </div>
      <label className="relative min-w-36 flex-1">
        <Search className="absolute left-2 top-1.5 size-3.5 text-muted-foreground" />
        <input
          aria-label="Search library"
          value={filters.text}
          onChange={event => setFilters({ text: event.target.value })}
          className="h-7 w-full rounded border border-border bg-panel-2 pl-7 pr-2 text-xs outline-none focus:border-primary"
          placeholder="Search library"
        />
      </label>
      <select
        aria-label="Minimum rating"
        value={filters.minRating}
        onChange={event => setFilters({ minRating: Number(event.target.value) })}
        className="h-7 rounded border border-border bg-panel-2 px-1.5 text-xs"
      >
        <option value={0}>Any rating</option>
        {[1, 2, 3, 4, 5].map(rating => (
          <option key={rating} value={rating}>
            {rating}+ stars
          </option>
        ))}
      </select>
      <select
        aria-label="Flag filter"
        value={filters.flag}
        onChange={event => setFilters({ flag: event.target.value as Filters["flag"] })}
        className="h-7 rounded border border-border bg-panel-2 px-1.5 text-xs"
      >
        <option value="any">Any flag</option>
        <option value="pick">Picks</option>
        <option value="reject">Rejected</option>
        <option value="unflagged">Unflagged</option>
      </select>
      <select
        aria-label="Colour label filter"
        value={filters.label ?? "any"}
        onChange={event => setFilters({ label: event.target.value as Filters["label"] })}
        className="h-7 rounded border border-border bg-panel-2 px-1.5 text-xs"
      >
        <option value="any">Any label</option>
        {LABEL_COLORS.map(label => (
          <option key={label} value={label}>
            {label}
          </option>
        ))}
      </select>
      <select
        aria-label="File type filter"
        value={filters.type}
        onChange={event => setFilters({ type: event.target.value as Filters["type"] })}
        className="h-7 rounded border border-border bg-panel-2 px-1.5 text-xs"
      >
        <option value="any">All types</option>
        <option value="raw">RAW</option>
        <option value="jpeg">JPEG</option>
      </select>
      <select
        aria-label="Edited filter"
        value={filters.edited}
        onChange={event => setFilters({ edited: event.target.value as Filters["edited"] })}
        className="h-7 rounded border border-border bg-panel-2 px-1.5 text-xs"
      >
        <option value="any">All edits</option>
        <option value="edited">Edited</option>
        <option value="unedited">Unedited</option>
      </select>
      <select
        aria-label="Sort photos"
        value={sort.key}
        onChange={event => setSort(event.target.value as SortKey)}
        className="h-7 rounded border border-border bg-panel-2 px-1.5 text-xs"
      >
        <option value="captureTime">Capture date</option>
        <option value="importedAt">Imported</option>
        <option value="fileName">Filename</option>
        <option value="rating">Rating</option>
        <option value="editedAt">Edited</option>
      </select>
      <button
        type="button"
        className="rounded border border-border p-1.5 hover:bg-accent"
        onClick={() => setSort(sort.key, sort.dir === "asc" ? "desc" : "asc")}
        aria-label="Reverse sort"
      >
        <ArrowDownAZ className={`size-3.5 ${sort.dir === "asc" ? "rotate-180" : ""}`} />
      </button>
      <label className="hidden items-center gap-1.5 text-[10px] text-muted-foreground md:flex">
        Size{" "}
        <input
          aria-label="Grid size"
          type="range"
          min={100}
          max={320}
          value={gridSize}
          onChange={event => setGridSize(Number(event.target.value))}
        />
      </label>
      <div className="flex items-center rounded border border-border p-0.5">
        {(["grid", "loupe", "compare", "survey", "cull"] as LibraryView[]).map(item => (
          <button
            type="button"
            key={item}
            className={`rounded px-1.5 py-1 text-[10px] uppercase ${view === item ? "bg-primary text-primary-foreground" : "hover:bg-accent"}`}
            onClick={() => setView(item)}
          >
            {item}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="rounded border border-border px-2 py-1.5 text-xs hover:bg-accent"
        onClick={clear}
      >
        Clear filters
      </button>
    </header>
  );
}

function ImportPopover({
  progress,
  onCancel,
}: {
  progress: NonNullable<ReturnType<typeof useLibrary.getState>["importProgress"]>;
  onCancel: () => void;
}) {
  return (
    <div className="absolute right-3 top-14 z-30 w-72 rounded border border-border bg-panel p-3 shadow-lg">
      <div className="flex items-center justify-between text-xs font-medium">
        <span>{progress.running ? `Importing ${progress.current}` : "Import complete"}</span>
        {progress.running ? (
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground"
            onClick={onCancel}
          >
            Cancel
          </button>
        ) : (
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => useLibrary.setState({ importProgress: null })}
            aria-label="Dismiss import summary"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded bg-muted">
        <div
          className="h-full bg-primary transition-[width]"
          style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 100}%` }}
        />
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
        <span>
          {progress.done}/{progress.total} processed
        </span>
        <span>{progress.skipped} duplicates</span>
      </div>
      {progress.failed.length > 0 && (
        <div className="mt-2 max-h-24 overflow-y-auto border-t border-border pt-2 text-[10px] text-red-300">
          {progress.failed.map(error => (
            <div key={`${error.name}-${error.reason}`}>
              {error.name}: {error.reason}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function EmptyState({ onImport }: { onImport: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-8">
      <div className="flex max-w-lg flex-col items-center rounded-xl border border-dashed border-border bg-panel px-8 py-12 text-center">
        <div className="mb-4 grid size-14 place-items-center rounded-full bg-primary/15 text-primary">
          <ImageIcon className="size-7" />
        </div>
        <h1 className="text-xl font-semibold tracking-tight">Your light table is ready.</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Drop a folder anywhere to start building a calm, searchable library. Originals stay
          untouched.
        </p>
        <div className="mt-6 flex gap-2">
          <button
            type="button"
            className="rounded bg-primary px-4 py-2 text-xs font-medium text-primary-foreground"
            onClick={onImport}
          >
            Import photos
          </button>
          <button
            type="button"
            className="rounded border border-border px-4 py-2 text-xs hover:bg-accent"
            onClick={() => window.dispatchEvent(new CustomEvent("luma:sample"))}
          >
            Try a sample photo
          </button>
        </div>
      </div>
    </div>
  );
}

function LibrarySidebar({
  storage,
  onImport,
  onFolder,
  onSmart,
}: {
  storage: { usage: number; quota: number } | null;
  onImport: () => void;
  onFolder: () => void;
  onSmart: () => void;
}) {
  const photos = useLibrary(s => s.photos);
  const filters = useLibrary(s => s.filters);
  const collections = useLibrary(s => s.collections);
  const setFilters = useLibrary(s => s.setFilters);
  const updateCollection = useLibrary(s => s.updateCollection);
  const deleteCollection = useLibrary(s => s.deleteCollection);
  const [folderOpen, setFolderOpen] = useState(true);
  const [collectionOpen, setCollectionOpen] = useState(true);
  const folders = useMemo(
    () => Array.from(new Set(photos.map(photo => photo.folder).filter(Boolean))).sort(),
    [photos]
  );
  const edited = photos.filter(photo => photo.edited).length;
  const setQuick = (patch: Partial<Filters>) =>
    setFilters({
      text: "",
      minRating: 0,
      flag: "any",
      label: "any",
      type: "any",
      edited: "any",
      collectionId: null,
      folder: null,
      ...patch,
    });
  const makeCollection = async () => {
    const name = window.prompt("Collection name");
    if (name?.trim())
      await useLibrary
        .getState()
        .createCollection({ name: name.trim(), kind: "manual", match: "all", rules: [] });
  };
  return (
    <aside className="hidden w-56 shrink-0 flex-col border-r border-border bg-panel lg:flex">
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide">Library</span>
        <div className="flex gap-1">
          <button
            type="button"
            className="rounded p-1 hover:bg-accent"
            onClick={onImport}
            aria-label="Import photos"
          >
            <Upload className="size-3.5" />
          </button>
          <button
            type="button"
            className="rounded p-1 hover:bg-accent"
            onClick={onFolder}
            aria-label="Import folder"
          >
            <FolderOpen className="size-3.5" />
          </button>
        </div>
      </div>
      <nav className="space-y-0.5 p-2">
        <QuickFilter
          active={
            !filters.collectionId && !filters.folder && !filters.flag && filters.edited === "any"
          }
          label="All photos"
          count={photos.length}
          onClick={() => setQuick({})}
          icon={<ImageIcon className="size-3.5" />}
        />
        <QuickFilter
          active={filters.flag === "pick"}
          label="Picks"
          count={photos.filter(photo => photo.flag === "pick").length}
          onClick={() => setQuick({ flag: "pick" })}
          icon={<Star className="size-3.5" />}
        />
        <QuickFilter
          active={filters.edited === "edited"}
          label="Edited"
          count={edited}
          onClick={() => setQuick({ edited: "edited" })}
          icon={<Edit3 className="size-3.5" />}
        />
        <QuickFilter
          active={filters.flag === "reject"}
          label="Rejected"
          count={photos.filter(photo => photo.flag === "reject").length}
          onClick={() => setQuick({ flag: "reject" })}
          icon={<X className="size-3.5" />}
        />
      </nav>
      <section className="border-t border-border p-2">
        <button
          type="button"
          className="flex w-full items-center justify-between px-1 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground"
          onClick={() => setFolderOpen(!folderOpen)}
        >
          Folders{" "}
          <ChevronDown
            className={`size-3 transition-transform ${folderOpen ? "" : "-rotate-90"}`}
          />
        </button>
        {folderOpen &&
          folders.map(folder => (
            <button
              type="button"
              key={folder}
              className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs ${filters.folder === folder ? "bg-primary/15 text-primary" : "hover:bg-accent"}`}
              onClick={() => setQuick({ folder })}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <Folder className="size-3.5 shrink-0" />
                <span className="truncate">{folder}</span>
              </span>
              <span className="font-mono text-[10px] text-muted-foreground">
                {photos.filter(photo => photo.folder === folder).length}
              </span>
            </button>
          ))}
      </section>
      <section className="border-t border-border p-2">
        <div className="flex items-center justify-between">
          <button
            type="button"
            className="flex items-center gap-1 px-1 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground"
            onClick={() => setCollectionOpen(!collectionOpen)}
          >
            <ChevronDown
              className={`size-3 transition-transform ${collectionOpen ? "" : "-rotate-90"}`}
            />{" "}
            Collections
          </button>
          <button
            type="button"
            className="rounded p-1 text-primary hover:bg-accent"
            onClick={makeCollection}
            aria-label="Create collection"
          >
            <Plus className="size-3.5" />
          </button>
        </div>
        {collectionOpen &&
          collections.map(collection => (
            <div key={collection.id} className="group flex items-center gap-1">
              <button
                type="button"
                className={`flex min-w-0 flex-1 items-center gap-1.5 rounded px-2 py-1 text-left text-xs ${filters.collectionId === collection.id ? "bg-primary/15 text-primary" : "hover:bg-accent"}`}
                onClick={() => setQuick({ collectionId: collection.id })}
                onDragOver={event => event.preventDefault()}
                onDrop={event => {
                  event.preventDefault();
                  const id = event.dataTransfer.getData("text/luma-photo");
                  if (id && collection.kind === "manual")
                    void useLibrary.getState().addToCollection([id], collection.id);
                }}
              >
                <span
                  className={`size-1.5 rounded-full ${collection.kind === "smart" ? "bg-primary" : "bg-muted-foreground"}`}
                />
                <span className="truncate">{collection.name}</span>
                <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                  {photos.filter(photo => matchCollection(photo, collection)).length}
                </span>
              </button>
              <button
                type="button"
                className="hidden rounded p-1 text-muted-foreground hover:text-foreground group-hover:block"
                onClick={async () => {
                  const name = window.prompt("Rename collection", collection.name);
                  if (name?.trim()) await updateCollection(collection.id, { name: name.trim() });
                }}
                aria-label={`Rename ${collection.name}`}
              >
                <Edit3 className="size-3" />
              </button>
              <button
                type="button"
                className="hidden rounded p-1 text-muted-foreground hover:text-red-300 group-hover:block"
                onClick={() => {
                  if (window.confirm(`Delete ${collection.name}?`))
                    void deleteCollection(collection.id);
                }}
                aria-label={`Delete ${collection.name}`}
              >
                <Trash2 className="size-3" />
              </button>
            </div>
          ))}
        <button
          type="button"
          className="mt-2 flex w-full items-center gap-1.5 rounded border border-dashed border-border px-2 py-1.5 text-left text-[11px] text-muted-foreground hover:border-primary hover:text-primary"
          onClick={onSmart}
        >
          <Zap className="size-3.5" /> New smart collection
        </button>
      </section>
      <div className="mt-auto border-t border-border p-2">
        <CatalogActions storage={storage} />
      </div>
    </aside>
  );
}

function QuickFilter({
  active,
  label,
  count,
  onClick,
  icon,
}: {
  active: boolean;
  label: string;
  count: number;
  onClick: () => void;
  icon: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs ${active ? "bg-primary/15 text-primary" : "hover:bg-accent"}`}
      onClick={onClick}
    >
      {icon}
      <span className="flex-1">{label}</span>
      <span className="font-mono text-[10px] text-muted-foreground">{count}</span>
    </button>
  );
}

function CatalogActions({ storage }: { storage: { usage: number; quota: number } | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
        onClick={() => setOpen(true)}
      >
        <Archive className="size-3.5" /> Catalog backup
      </button>
      {storage && (
        <div className="mt-2 text-[10px] text-muted-foreground">
          Storage {formatBytes(storage.usage)} / {formatBytes(storage.quota)}
        </div>
      )}
      <button
        type="button"
        className="mt-2 flex items-center gap-1.5 rounded px-2 py-1 text-[10px] text-muted-foreground hover:text-primary"
        onClick={() =>
          void requestPersistence().then(ok =>
            toast[ok ? "success" : "warning"](
              ok ? "Persistent storage enabled" : "Browser declined persistent storage"
            )
          )
        }
      >
        <Cloud className="size-3" /> Keep catalog offline
      </button>
      {open && <CatalogDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function MetadataSidebar({ photo, selection }: { photo: PhotoRecord | null; selection: string[] }) {
  const updatePhotos = useLibrary(s => s.updatePhotos);
  const setRating = useLibrary(s => s.setRating);
  const setFlag = useLibrary(s => s.setFlag);
  const setLabel = useLibrary(s => s.setLabel);
  const addKeywords = useLibrary(s => s.addKeywords);
  const removeKeyword = useLibrary(s => s.removeKeyword);
  const version = useLibrary(s => (photo ? (s.thumbVersion[photo.id] ?? 0) : 0));
  const [url, setUrl] = useState<string | null>(null);
  const [keyword, setKeyword] = useState("");
  const [exifOpen, setExifOpen] = useState(false);
  const ids = selection.length > 1 ? selection : photo ? [photo.id] : [];
  useEffect(() => {
    let alive = true;
    if (photo)
      void thumbUrl(photo, version).then(value => {
        if (alive) setUrl(value);
      });
    else setUrl(null);
    return () => {
      alive = false;
    };
  }, [photo, version]);
  if (!photo)
    return (
      <aside className="hidden w-64 shrink-0 border-l border-border bg-panel p-3 lg:block">
        <div className="grid h-full place-items-center text-center text-xs text-muted-foreground">
          <Info className="mb-2 size-5" />
          Select a photo to inspect metadata.
        </div>
      </aside>
    );
  const saveKeyword = () => {
    const values = keyword
      .split(",")
      .map(item => item.trim())
      .filter(Boolean);
    if (values.length) {
      void addKeywords(ids, values);
      setKeyword("");
    }
  };
  return (
    <aside className="hidden w-64 shrink-0 overflow-y-auto border-l border-border bg-panel p-3 lg:block">
      <div className="mb-3 flex aspect-[4/3] overflow-hidden rounded border border-border bg-panel-2">
        {url && <img src={url} alt={photo.fileName} className="h-full w-full object-cover" />}
      </div>
      <div className="mb-3 text-[10px] text-muted-foreground">
        {selection.length > 1 ? `${selection.length} photos selected` : photo.fileName}
      </div>
      {selection.length <= 1 && (
        <>
          <input
            aria-label="Photo title"
            defaultValue={photo.title}
            key={`${photo.id}-title-${photo.title}`}
            onBlur={event => void updatePhotos([photo.id], { title: event.target.value })}
            className="mb-2 h-7 w-full rounded border border-border bg-panel-2 px-2 text-xs"
            placeholder="Title"
          />
          <textarea
            aria-label="Photo caption"
            defaultValue={photo.caption}
            key={`${photo.id}-caption-${photo.caption}`}
            onBlur={event => void updatePhotos([photo.id], { caption: event.target.value })}
            className="mb-3 min-h-16 w-full resize-y rounded border border-border bg-panel-2 p-2 text-xs"
            placeholder="Caption"
          />
        </>
      )}
      <div className="mb-3">
        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          Keywords
        </div>
        <div className="mb-1 flex flex-wrap gap-1">
          {photo.keywords.map(item => (
            <button
              type="button"
              key={item}
              className="inline-flex items-center gap-1 rounded-full bg-accent px-1.5 py-0.5 text-[10px]"
              onClick={() => void removeKeyword(ids, item)}
            >
              {item} <X className="size-2.5" />
            </button>
          ))}
        </div>
        <input
          aria-label="Add keywords"
          value={keyword}
          onChange={event => setKeyword(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter" || event.key === ",") {
              event.preventDefault();
              saveKeyword();
            }
          }}
          onBlur={saveKeyword}
          className="h-6 w-full rounded border border-border bg-panel-2 px-2 text-[10px]"
          placeholder="Add keyword…"
        />
      </div>
      <div className="mb-3">
        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          Rating
        </div>
        <div className="flex gap-1">
          {[0, 1, 2, 3, 4, 5].map(rating => (
            <button
              type="button"
              key={rating}
              className={`text-sm ${rating <= photo.rating && rating > 0 ? "text-primary" : "text-muted-foreground"}`}
              onClick={() => void setRating(ids, rating)}
              aria-label={`${rating} stars`}
            >
              {rating === 0 ? "–" : "★"}
            </button>
          ))}
        </div>
      </div>
      <div className="mb-3 flex gap-1">
        <button
          type="button"
          className={`rounded border px-2 py-1 text-[10px] ${photo.flag === "pick" ? "border-primary text-primary" : "border-border"}`}
          onClick={() => void setFlag(ids, photo.flag === "pick" ? null : "pick")}
        >
          Pick
        </button>
        <button
          type="button"
          className={`rounded border px-2 py-1 text-[10px] ${photo.flag === "reject" ? "border-red-300 text-red-300" : "border-border"}`}
          onClick={() => void setFlag(ids, photo.flag === "reject" ? null : "reject")}
        >
          Reject
        </button>
      </div>
      <div className="mb-3">
        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          Label
        </div>
        <div className="flex gap-1.5">
          {LABEL_COLORS.map(label => (
            <button
              type="button"
              key={label}
              className={`size-4 rounded-full ${LABEL_STYLES[label]} ${photo.label === label ? "ring-2 ring-primary ring-offset-1 ring-offset-panel" : "opacity-60"}`}
              onClick={() => void setLabel(ids, label)}
              aria-label={`${label} label`}
            />
          ))}
        </div>
      </div>
      <button
        type="button"
        className="flex w-full items-center justify-between border-t border-border pt-2 text-left text-[10px] font-semibold uppercase tracking-wide text-muted-foreground"
        onClick={() => setExifOpen(!exifOpen)}
      >
        EXIF{" "}
        <ChevronDown className={`size-3 transition-transform ${exifOpen ? "" : "-rotate-90"}`} />
      </button>
      {exifOpen && (
        <div className="mt-2 divide-y divide-border text-[10px]">
          {Object.entries({
            make: photo.exif.make,
            model: photo.exif.model,
            lens: photo.exif.lens,
            iso: photo.exif.iso,
            exposureTime: photo.exif.exposureTime,
            fNumber: photo.exif.fNumber,
            focalLength: photo.exif.focalLength,
            software: photo.exif.software,
            ...photo.exif.all,
          })
            .filter((entry): entry is [string, string | number] => entry[1] !== undefined)
            .map(([key, value]) => (
              <div key={key} className="flex justify-between gap-2 py-1">
                <span className="text-muted-foreground">{key}</span>
                <span className="max-w-36 truncate text-right font-mono">{String(value)}</span>
              </div>
            ))}
        </div>
      )}
    </aside>
  );
}

function VirtualGrid({
  photos,
  gridSize,
  activeId,
  selection,
  onSelect,
  onOpen,
}: {
  photos: PhotoRecord[];
  gridSize: number;
  activeId: string | null;
  selection: string[];
  onSelect: (id: string, mode: "single" | "toggle" | "range") => void;
  onOpen: (id: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [width, setWidth] = useState(900);
  const rowHeight = gridSize * 0.78 + 46;
  const columns = Math.max(1, Math.floor((width + 8) / (gridSize + 8)));
  const rows = Math.ceil(photos.length / columns);
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - 3);
  const end = Math.min(rows, start + Math.ceil(720 / rowHeight) + 6);
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node);
    setWidth(node.clientWidth);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={root}
      className="min-h-0 flex-1 overflow-auto outline-none"
      tabIndex={0}
      onScroll={event => setScrollTop(event.currentTarget.scrollTop)}
      aria-label="Photo grid"
    >
      <div className="relative" style={{ height: rows * rowHeight }}>
        <div className="absolute inset-x-0" style={{ top: start * rowHeight }}>
          {Array.from({ length: end - start }, (_, rowOffset) => {
            const row = start + rowOffset;
            return (
              <div
                key={row}
                className="absolute inset-x-0 grid gap-2 px-3"
                style={{
                  top: rowOffset * rowHeight,
                  gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                }}
              >
                {photos.slice(row * columns, (row + 1) * columns).map(photo => (
                  <PhotoCell
                    key={photo.id}
                    photo={photo}
                    size={gridSize}
                    active={photo.id === activeId}
                    selected={selection.includes(photo.id)}
                    onSelect={onSelect}
                    onOpen={onOpen}
                  />
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function PhotoCell({
  photo,
  size,
  active,
  selected,
  onSelect,
  onOpen,
}: {
  photo: PhotoRecord;
  size: number;
  active: boolean;
  selected: boolean;
  onSelect: (id: string, mode: "single" | "toggle" | "range") => void;
  onOpen: (id: string) => void;
}) {
  const version = useLibrary(s => s.thumbVersion[photo.id] ?? 0);
  const [url, setUrl] = useState<string | null>(null);
  const collections = useLibrary(s => s.collections);
  const selection = useLibrary(s => s.selection);
  const expandedStacks = useLibrary(s => s.expandedStacks);

  useEffect(() => {
    let alive = true;
    void thumbUrl(photo, version).then(value => {
      if (alive) setUrl(value);
    });
    return () => {
      alive = false;
    };
  }, [photo, version]);

  const ids = selection.includes(photo.id) ? selection : [photo.id];
  const onAction = async (action: string, value?: string) => {
    if (action === "develop") onOpen(photo.id);
    if (action === "rating") await useLibrary.getState().setRating(ids, Number(value));
    if (action === "flag")
      await useLibrary.getState().setFlag(ids, value === "none" ? null : (value as Flag));
    if (action === "label") await useLibrary.getState().setLabel(ids, value as ColorLabel);
    if (action === "copy") {
      const edit = await loadEdit(photo.id);
      useDevelop.setState({
        copied: {
          stack: edit.stack,
          groups: ["basic", "toneCurve", "hsl", "colorGrading", "detail", "optics", "geometry"],
        },
      });
      toast.success("Settings copied");
    }
    if (action === "paste") {
      const copied = useDevelop.getState().copied;
      if (copied)
        for (const id of ids) {
          const current = await loadEdit(id);
          await saveStackFor(
            id,
            mergeGroups(current.stack, copied.stack, copied.groups),
            "Paste settings"
          );
        }
    }
    if (action === "sync") useUi.getState().openSync(ids);
    if (action === "export") useUi.getState().openExport(ids);
    if (action === "virtual") await useLibrary.getState().createVirtualCopy(photo.id);
    if (action === "stack") await useLibrary.getState().stackSelection();
    if (action === "unstack" && photo.stackId) await useLibrary.getState().unstack(photo.stackId);
    if (
      action === "delete" &&
      window.confirm(`Delete ${ids.length} photo${ids.length === 1 ? "" : "s"} from the catalog?`)
    )
      await useLibrary.getState().deletePhotos(ids);
    if (action === "collection" && value) await useLibrary.getState().addToCollection(ids, value);
    if (action === "preset" && value) {
      const preset = BUILTIN_PRESETS.find(item => item.id === value);
      if (preset) {
        for (const id of ids) {
          const edit = await loadEdit(id);
          await saveStackFor(id, applyPreset(edit.stack, preset, 1), `Preset: ${preset.name}`);
        }
        toast.success(`Applied ${preset.name}`);
      }
    }
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className={`group relative overflow-hidden rounded border bg-panel-2 ${active ? "border-primary ring-1 ring-primary" : selected ? "border-primary/60" : "border-border"}`}
          style={{ height: size * 0.78 + 46 }}
          onClick={event =>
            onSelect(
              photo.id,
              event.shiftKey ? "range" : event.metaKey || event.ctrlKey ? "toggle" : "single"
            )
          }
          onDoubleClick={() => onOpen(photo.id)}
          draggable
          onDragStart={event => event.dataTransfer.setData("text/luma-photo", photo.id)}
        >
          {url ? (
            <img
              src={url}
              alt={photo.fileName}
              className="h-[calc(100%-28px)] w-full object-cover"
            />
          ) : (
            <div className="h-[calc(100%-28px)] w-full animate-pulse bg-muted" />
          )}
          {photo.label && (
            <span className={`absolute inset-x-0 top-0 h-1 ${LABEL_STYLES[photo.label]}`} />
          )}
          {photo.rating > 0 && (
            <span className="absolute bottom-7 left-1 text-[10px] tracking-[-2px] text-primary">
              {"★".repeat(photo.rating)}
            </span>
          )}
          <div className="absolute right-1 top-1 flex gap-1 text-[10px]">
            {photo.flag === "pick" && (
              <span className="rounded bg-primary px-1 text-primary-foreground">P</span>
            )}
            {photo.flag === "reject" && (
              <span className="rounded bg-red-400 px-1 text-white">X</span>
            )}
            {photo.edited && <span className="rounded bg-black/65 px-1 text-white">E</span>}
            {photo.aiEdited && (
              <span className="rounded bg-primary px-1 text-primary-foreground">AI</span>
            )}
          </div>
          {photo.virtualOf && (
            <span className="absolute left-1 top-1 rounded bg-black/65 px-1 text-[9px] text-white">
              VC
            </span>
          )}
          {photo.stackId && !expandedStacks.includes(photo.stackId) && (
            <button
              type="button"
              className="absolute bottom-7 right-1 rounded bg-black/70 px-1 text-[9px] text-white"
              onClick={event => {
                event.stopPropagation();
                useLibrary.getState().toggleStack(photo.stackId as string);
              }}
            >
              {useLibrary.getState().photos.filter(item => item.stackId === photo.stackId).length}
            </button>
          )}
          <div
            className="absolute inset-x-0 bottom-0 truncate bg-panel px-1.5 py-1 text-[10px]"
            title={photo.fileName}
          >
            {photo.fileName}
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        <ContextMenuItem onSelect={() => void onAction("develop")}>Open in Develop</ContextMenuItem>
        <ContextMenuSub>
          <ContextMenuSubTrigger>Rating</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {[0, 1, 2, 3, 4, 5].map(rating => (
              <ContextMenuItem
                key={rating}
                onSelect={() => void onAction("rating", String(rating))}
              >
                {rating === 0 ? "Clear rating" : `${"★".repeat(rating)} (${rating})`}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSub>
          <ContextMenuSubTrigger>Flag</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            <ContextMenuItem onSelect={() => void onAction("flag", "pick")}>Pick</ContextMenuItem>
            <ContextMenuItem onSelect={() => void onAction("flag", "reject")}>
              Reject
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => void onAction("flag", "none")}>Unflag</ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSub>
          <ContextMenuSubTrigger>Label</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {LABEL_COLORS.map(label => (
              <ContextMenuItem key={label} onSelect={() => void onAction("label", label)}>
                {label}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => void onAction("virtual")}>
          Create virtual copy
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => void onAction(photo.stackId ? "unstack" : "stack")}>
          {photo.stackId ? "Unstack" : "Stack selection"}
        </ContextMenuItem>
        <ContextMenuSub>
          <ContextMenuSubTrigger>Add to collection</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {collections
              .filter(c => c.kind === "manual")
              .map(collection => (
                <ContextMenuItem
                  key={collection.id}
                  onSelect={() => void onAction("collection", collection.id)}
                >
                  {collection.name}
                </ContextMenuItem>
              ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => void onAction("copy")}>Copy settings…</ContextMenuItem>
        <ContextMenuItem onSelect={() => void onAction("paste")}>Paste settings</ContextMenuItem>
        <ContextMenuItem onSelect={() => void onAction("sync")}>Sync settings…</ContextMenuItem>
        <ContextMenuSub>
          <ContextMenuSubTrigger>Apply preset…</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {Array.from(new Set(BUILTIN_PRESETS.map(item => item.category))).map(category => (
              <ContextMenuSub key={category}>
                <ContextMenuSubTrigger>{category}</ContextMenuSubTrigger>
                <ContextMenuSubContent>
                  {BUILTIN_PRESETS.filter(item => item.category === category).map(preset => (
                    <ContextMenuItem
                      key={preset.id}
                      onSelect={() => void onAction("preset", preset.id)}
                    >
                      {preset.name}
                    </ContextMenuItem>
                  ))}
                </ContextMenuSubContent>
              </ContextMenuSub>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuItem onSelect={() => void onAction("export")}>Export…</ContextMenuItem>
        <ContextMenuItem variant="destructive" onSelect={() => void onAction("delete")}>
          Delete from catalog
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
function LoupeView({ photo, photos }: { photo: PhotoRecord | null; photos: PhotoRecord[] }) {
  const setActive = useLibrary(s => s.setActive);
  const [, navigate] = useLocation();
  const index = photo ? photos.findIndex(item => item.id === photo.id) : -1;
  const move = (delta: number) => {
    const next = photos[index + delta];
    if (next) setActive(next.id);
  };
  return (
    <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black/20 p-5">
      {photo ? (
        <LoupeImage photo={photo} />
      ) : (
        <span className="text-sm text-muted-foreground">Select a photo</span>
      )}
      <button
        type="button"
        className="absolute left-3 rounded-full bg-panel/80 p-2 hover:bg-panel disabled:opacity-30"
        onClick={() => move(-1)}
        disabled={index <= 0}
        aria-label="Previous photo"
      >
        <ArrowLeft className="size-4" />
      </button>
      <button
        type="button"
        className="absolute right-3 rounded-full bg-panel/80 p-2 hover:bg-panel disabled:opacity-30"
        onClick={() => move(1)}
        disabled={index < 0 || index >= photos.length - 1}
        aria-label="Next photo"
      >
        <ArrowRight className="size-4" />
      </button>
      {photo && (
        <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 gap-2 rounded bg-panel/85 px-3 py-1.5 text-xs">
          <span>{photo.fileName}</span>
          <span className="text-primary">{"★".repeat(photo.rating)}</span>
          <button
            type="button"
            className="text-primary hover:underline"
            onClick={() => navigate(`/develop/${photo.id}`)}
          >
            Develop
          </button>
        </div>
      )}
    </div>
  );
}

function LoupeImage({ photo }: { photo: PhotoRecord }) {
  const version = useLibrary(s => s.thumbVersion[photo.id] ?? 0);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    void thumbUrl(photo, version).then(setUrl);
  }, [photo, version]);
  return url ? (
    <img src={url} alt={photo.fileName} className="max-h-full max-w-full object-contain" />
  ) : (
    <div className="h-2/3 w-2/3 animate-pulse bg-muted" />
  );
}

function CompareView({
  active,
  selection,
  visible,
}: {
  active: PhotoRecord | null;
  selection: string[];
  visible: PhotoRecord[];
}) {
  const secondId =
    selection.find(id => id !== active?.id) ??
    visible.find(photo => photo.id !== active?.id)?.id ??
    null;
  const second = secondId ? (useLibrary.getState().byId.get(secondId) ?? null) : null;
  const [zoom, setZoom] = useState(1);
  return (
    <div className="min-h-0 flex-1 overflow-auto bg-black/20 p-5">
      <div className="mb-2 flex items-center justify-center gap-2 text-[10px] text-muted-foreground">
        <span>Synced zoom</span>
        <input
          aria-label="Compare zoom"
          type="range"
          min={1}
          max={3}
          step={0.1}
          value={zoom}
          onChange={event => setZoom(Number(event.target.value))}
        />
      </div>
      <div className="grid h-[calc(100%-2rem)] min-h-0 grid-cols-2 gap-2">
        {[active, second].map((photo, index) => (
          <div
            key={index}
            className="flex min-h-0 items-center justify-center overflow-hidden rounded border border-border bg-black/30"
          >
            <CompareImage photo={photo} zoom={zoom} />
          </div>
        ))}
      </div>
    </div>
  );
}

function CompareImage({ photo, zoom }: { photo: PhotoRecord | null; zoom: number }) {
  const version = useLibrary(s => (photo ? (s.thumbVersion[photo.id] ?? 0) : 0));
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (photo) void thumbUrl(photo, version).then(setUrl);
    else setUrl(null);
  }, [photo, version]);
  return url ? (
    <img
      src={url}
      alt={photo?.fileName ?? ""}
      className="max-h-full max-w-full object-contain transition-transform"
      style={{ transform: `scale(${zoom})` }}
    />
  ) : (
    <span className="text-xs text-muted-foreground">No comparison photo</span>
  );
}

function SurveyView({ photos }: { photos: PhotoRecord[] }) {
  const setActive = useLibrary(s => s.setActive);
  const setFlag = useLibrary(s => s.setFlag);
  return (
    <div className="min-h-0 flex-1 overflow-auto p-3">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-4">
        {photos.map(photo => (
          <button
            type="button"
            key={photo.id}
            className="group relative aspect-[4/3] overflow-hidden rounded border border-border bg-panel-2 hover:border-primary"
            onClick={() => setActive(photo.id)}
            onDoubleClick={() => void setFlag([photo.id], "reject")}
            title="Click to activate; double-click to reject"
          >
            <SurveyImage photo={photo} />
            <span className="absolute inset-x-0 bottom-0 truncate bg-black/70 px-1.5 py-1 text-left text-[10px] text-white">
              {photo.fileName}
            </span>
            {photo.flag === "reject" && (
              <span className="absolute right-1 top-1 rounded bg-red-400 px-1 text-[9px] text-white">
                REJECTED
              </span>
            )}
          </button>
        ))}
      </div>
      {photos.length === 0 && (
        <div className="grid h-full place-items-center text-sm text-muted-foreground">
          Select multiple photos to survey.
        </div>
      )}
    </div>
  );
}

function SurveyImage({ photo }: { photo: PhotoRecord }) {
  const version = useLibrary(s => s.thumbVersion[photo.id] ?? 0);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    void thumbUrl(photo, version).then(setUrl);
  }, [photo, version]);
  return url ? (
    <img src={url} alt={photo.fileName} className="h-full w-full object-cover" />
  ) : (
    <div className="h-full w-full animate-pulse bg-muted" />
  );
}

function CatalogDialog({ onClose }: { onClose: () => void }) {
  const [includeOriginals, setIncludeOriginals] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const backup = async () => {
    setBusy(true);
    try {
      const blob = await exportCatalog({ includeOriginals }, setProgress);
      downloadBlob(blob, `luma-catalog-${new Date().toISOString().slice(0, 10)}.zip`);
      toast.success("Catalog backup downloaded");
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Catalog export failed");
    } finally {
      setBusy(false);
    }
  };
  const restore = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const report = await importCatalog(file);
      await useLibrary.getState().load();
      toast.success(`Imported ${report.photos} photos and ${report.collections} collections`);
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Catalog import failed");
    } finally {
      setBusy(false);
      event.target.value = "";
    }
  };
  return (
    <Modal title="Catalog backup" onClose={onClose}>
      <p className="text-xs text-muted-foreground">
        Export your catalog metadata, edit history, collections, and optionally original files.
      </p>
      <label className="mt-4 flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={includeOriginals}
          onChange={event => setIncludeOriginals(event.target.checked)}
        />{" "}
        Include originals in backup
      </label>
      {busy && (
        <div className="mt-3 h-1.5 overflow-hidden rounded bg-muted">
          <div className="h-full bg-primary" style={{ width: `${progress * 100}%` }} />
        </div>
      )}
      <div className="mt-5 flex flex-wrap justify-between gap-2">
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded border border-border px-3 py-1.5 text-xs hover:bg-accent"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
        >
          <Download className="size-3.5" /> Import zip
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={restore}
        />
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded bg-primary px-3 py-1.5 text-xs text-primary-foreground disabled:opacity-50"
          onClick={() => void backup()}
          disabled={busy}
        >
          <Archive className="size-3.5" /> Export catalog
        </button>
      </div>
    </Modal>
  );
}

function SmartCollectionDialog({ onClose }: { onClose: () => void }) {
  const photos = useLibrary(s => s.photos);
  const createCollection = useLibrary(s => s.createCollection);
  const [name, setName] = useState("New smart collection");
  const [match, setMatch] = useState<"all" | "any">("all");
  const [rules, setRules] = useState<SmartRule[]>([{ field: "rating", op: ">=", value: 3 }]);
  const addRule = () =>
    setRules(current => [...current, { field: "keyword", op: "contains", value: "" }]);
  const updateRule = (index: number, patch: Record<string, unknown>) =>
    setRules(current =>
      current.map((rule, i) => (i === index ? ({ ...rule, ...patch } as SmartRule) : rule))
    );
  const count = photos.filter(
    photo =>
      rules.length === 0 ||
      (match === "all"
        ? rules.every(rule => matchRule(photo, rule))
        : rules.some(rule => matchRule(photo, rule)))
  ).length;
  const save = async () => {
    if (!name.trim()) return;
    await createCollection({ name: name.trim(), kind: "smart", match, rules });
    toast.success("Smart collection created");
    onClose();
  };
  return (
    <Modal title="New smart collection" onClose={onClose}>
      <div className="space-y-3">
        <input
          aria-label="Smart collection name"
          value={name}
          onChange={event => setName(event.target.value)}
          className="h-8 w-full rounded border border-border bg-panel-2 px-2 text-xs"
        />
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">
            Match{" "}
            <select
              value={match}
              onChange={event => setMatch(event.target.value as "all" | "any")}
              className="ml-1 rounded border border-border bg-panel-2 px-1.5 py-1 text-xs"
            >
              <option value="all">all rules</option>
              <option value="any">any rule</option>
            </select>
          </span>
          <span className="font-mono text-[11px] text-primary">{count} matches</span>
        </div>
        {rules.map((rule, index) => (
          <SmartRuleRow
            key={index}
            rule={rule}
            onChange={patch => updateRule(index, patch)}
            onRemove={() => setRules(current => current.filter((_, i) => i !== index))}
          />
        ))}
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded border border-dashed border-border px-2 py-1.5 text-xs hover:border-primary hover:text-primary"
          onClick={addRule}
        >
          <Plus className="size-3.5" /> Add rule
        </button>
      </div>
      <div className="mt-5 flex justify-end">
        <button
          type="button"
          className="rounded bg-primary px-3 py-1.5 text-xs text-primary-foreground"
          onClick={() => void save()}
        >
          Create collection
        </button>
      </div>
    </Modal>
  );
}

function SmartRuleRow({
  rule,
  onChange,
  onRemove,
}: {
  rule: SmartRule;
  onChange: (patch: Record<string, unknown>) => void;
  onRemove: () => void;
}) {
  const field = rule.field as SmartField;
  const needsNumber = field === "rating" || field === "iso" || field === "captureTime";
  const needsBool = field === "edited" || field === "raw";
  const needsEnum = field === "flag" || field === "label";
  return (
    <div className="flex items-center gap-1.5 rounded border border-border bg-panel-2 p-1.5">
      <select
        aria-label="Smart rule field"
        value={field}
        onChange={event => {
          const next = event.target.value as SmartField;
          const patch: Record<string, unknown> =
            next === "rating"
              ? { field: next, op: ">=", value: 3 }
              : next === "flag"
                ? { field: next, op: "=", value: "pick" }
                : next === "label"
                  ? { field: next, op: "=", value: "red" }
                  : next === "edited" || next === "raw"
                    ? { field: next, op: "=", value: true }
                    : { field: next, op: "contains", value: "" };
          onChange(patch);
        }}
        className="w-24 rounded border border-border bg-panel px-1 py-1 text-[10px]"
      >
        <option value="rating">Rating</option>
        <option value="flag">Flag</option>
        <option value="label">Label</option>
        <option value="keyword">Keyword</option>
        <option value="camera">Camera</option>
        <option value="lens">Lens</option>
        <option value="fileName">Filename</option>
        <option value="iso">ISO</option>
        <option value="edited">Edited</option>
        <option value="raw">RAW</option>
        <option value="captureTime">Capture date</option>
      </select>
      {needsNumber ? (
        <>
          <select
            value={rule.op}
            onChange={event => onChange({ op: event.target.value as SmartRule["op"] })}
            className="w-10 rounded border border-border bg-panel px-1 py-1 text-[10px]"
          >
            <option value=">=">≥</option>
            <option value="<=">≤</option>
            <option value="=">=</option>
          </select>
          <input
            type="number"
            value={typeof rule.value === "number" ? rule.value : 0}
            onChange={event => onChange({ value: Number(event.target.value) })}
            className="min-w-0 flex-1 rounded border border-border bg-panel px-1.5 py-1 text-[10px]"
          />
        </>
      ) : needsBool ? (
        <select
          value={String(rule.value)}
          onChange={event => onChange({ value: event.target.value === "true" })}
          className="min-w-0 flex-1 rounded border border-border bg-panel px-1.5 py-1 text-[10px]"
        >
          <option value="true">Yes</option>
          <option value="false">No</option>
        </select>
      ) : needsEnum ? (
        <select
          value={String(rule.value)}
          onChange={event => onChange({ value: event.target.value })}
          className="min-w-0 flex-1 rounded border border-border bg-panel px-1.5 py-1 text-[10px]"
        >
          {field === "flag" ? (
            <>
              <option value="pick">Pick</option>
              <option value="reject">Reject</option>
              <option value="none">Unflagged</option>
            </>
          ) : (
            <>
              <option value="red">Red</option>
              <option value="yellow">Yellow</option>
              <option value="green">Green</option>
              <option value="blue">Blue</option>
              <option value="purple">Purple</option>
              <option value="none">No label</option>
            </>
          )}
        </select>
      ) : (
        <>
          <span className="text-[10px] text-muted-foreground">contains</span>
          <input
            value={typeof rule.value === "string" ? rule.value : ""}
            onChange={event => onChange({ value: event.target.value })}
            className="min-w-0 flex-1 rounded border border-border bg-panel px-1.5 py-1 text-[10px]"
          />
        </>
      )}
      <button
        type="button"
        className="rounded p-1 text-muted-foreground hover:text-red-300"
        onClick={onRemove}
        aria-label="Remove smart rule"
      >
        <X className="size-3" />
      </button>
    </div>
  );
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-lg rounded-lg border border-border bg-panel p-4 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">{title}</h2>
          <button
            type="button"
            className="rounded p-1 hover:bg-accent"
            onClick={onClose}
            aria-label="Close dialog"
          >
            <X className="size-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function formatBytes(value: number): string {
  if (!value) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  return `${(value / 1024 ** i).toFixed(i ? 1 : 0)} ${units[i]}`;
}
