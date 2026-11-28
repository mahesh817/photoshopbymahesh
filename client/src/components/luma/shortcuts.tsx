/**
 * Global keyboard map (Lightroom-style, original implementation) and the
 * `?` cheat sheet. Library-grid specific keys are handled by the grid; here
 * we handle module switching, develop tools and history.
 */
import { useEffect } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { EDIT_GROUPS } from "@shared/editSchema";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useDevelop, type CompareMode } from "@/core/store/develop";
import { useLibrary, visiblePhotos } from "@/core/store/library";
import { useUi } from "@/core/store/ui";
import type { ColorLabel } from "@/core/db/db";

export const SHORTCUTS: { group: string; items: [string, string][] }[] = [
  {
    group: "Modules & views",
    items: [
      ["G", "Library grid"],
      ["E", "Library loupe"],
      ["D", "Develop selected photo"],
      ["Ctrl/⌘ E", "Export selected"],
      ["Tab", "Show / hide side panels"],
      ["F", "Show / hide filmstrip"],
      ["?", "This cheat sheet"],
    ],
  },
  {
    group: "Develop view",
    items: [
      ["\\", "Before / after"],
      ["Y", "Cycle split / side-by-side compare"],
      ["Z", "Zoom fit ↔ 100%"],
      ["Ctrl/⌘ + / −", "Zoom in / out"],
      ["J", "Clipping warnings"],
      ["Alt while dragging", "Temporary clipping preview"],
      ["← / →", "Previous / next photo"],
    ],
  },
  {
    group: "Tools",
    items: [
      ["R", "Crop & straighten (Enter apply, Esc cancel)"],
      ["Q", "Spot heal / clone"],
      ["K", "Brush mask"],
      ["M", "Linear gradient mask"],
      ["Shift M", "Radial gradient mask"],
      ["W", "White balance eyedropper"],
      ["T", "Targeted HSL adjustment"],
      ["O", "Mask overlay"],
      ["[ / ]", "Brush / heal size"],
      ["Esc", "Leave tool / reject AI suggestion"],
    ],
  },
  {
    group: "Rating & flags",
    items: [
      ["0–5", "Star rating"],
      ["6–9", "Colour label red / yellow / green / blue"],
      ["P / X / U", "Pick / reject / unflag"],
    ],
  },
  {
    group: "Editing",
    items: [
      ["Ctrl/⌘ Z", "Undo"],
      ["Shift Ctrl/⌘ Z", "Redo"],
      ["Ctrl/⌘ C", "Copy all settings"],
      ["Shift Ctrl/⌘ C", "Copy selected settings…"],
      ["Ctrl/⌘ V", "Paste settings"],
      ["Ctrl/⌘ '", "Create virtual copy"],
      ["Double-click label", "Reset slider"],
      ["Shift drag", "Fine slider control"],
    ],
  },
];

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
};

export function useGlobalShortcuts(): void {
  const [location, navigate] = useLocation();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      // Radix dialogs: let them handle their own keys
      if (document.querySelector("[role=dialog][data-state=open]") && e.key !== "?") return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key;
      const lower = key.toLowerCase();
      const dev = useDevelop.getState();
      const lib = useLibrary.getState();
      const ui = useUi.getState();
      const inDevelop = location.startsWith("/develop/");
      const libraryFocused = !inDevelop && document.activeElement && document.activeElement !== document.body;
      const currentIds = inDevelop && dev.photoId ? [dev.photoId] : lib.selection.length ? lib.selection : lib.activeId ? [lib.activeId] : [];

      if (key === "?" || (key === "/" && e.shiftKey)) {
        e.preventDefault();
        ui.set("cheatSheetOpen", !ui.cheatSheetOpen);
        return;
      }
      if (mod && lower === "z") {
        if (!inDevelop) return;
        e.preventDefault();
        if (e.shiftKey) dev.redo();
        else dev.undo();
        return;
      }
      if (mod && lower === "y" && inDevelop) {
        e.preventDefault();
        dev.redo();
        return;
      }
      if (mod && lower === "e") {
        e.preventDefault();
        if (currentIds.length) ui.openExport(currentIds);
        return;
      }
      if (mod && lower === "c" && inDevelop) {
        if (window.getSelection()?.toString()) return;
        e.preventDefault();
        if (e.shiftKey && dev.photoId) ui.openSync([]);
        else {
          dev.copySettings([...EDIT_GROUPS]);
          toast.success("Settings copied");
        }
        return;
      }
      if (mod && lower === "v") {
        if (!dev.copied) return;
        e.preventDefault();
        if (inDevelop) {
          dev.pasteSettings();
          toast.success("Settings pasted");
        }
        return;
      }
      if (mod && key === "'") {
        e.preventDefault();
        const id = currentIds[0];
        if (id) void lib.createVirtualCopy(id).then(nid => {
          toast.success("Virtual copy created");
          if (inDevelop) navigate(`/develop/${nid}`);
        });
        return;
      }
      if (mod && (key === "=" || key === "+" || key === "-")) {
        if (!inDevelop) return;
        e.preventDefault();
        const z = dev.view.zoom;
        const cur = typeof z === "number" ? z : 0.25;
        dev.setView({ zoom: Math.min(8, Math.max(0.05, key === "-" ? cur / 1.5 : cur * 1.5)) });
        return;
      }
      if (mod || e.altKey) return;

      // module switching
      if (lower === "g") {
        lib.setView("grid");
        if (inDevelop) navigate("/");
        return;
      }
      if (lower === "e" && !e.shiftKey) {
        lib.setView("loupe");
        if (dev.photoId) lib.setActive(dev.photoId);
        if (inDevelop) navigate("/");
        return;
      }
      if (lower === "d") {
        const id = inDevelop ? dev.photoId : lib.activeId ?? lib.selection[0];
        if (id && !inDevelop) navigate(`/develop/${id}`);
        return;
      }
      if (key === "Tab") {
        e.preventDefault();
        const both = ui.leftOpen || ui.rightOpen;
        ui.set("leftOpen", !both);
        ui.set("rightOpen", !both);
        return;
      }
      if (lower === "f") {
        ui.set("filmstripOpen", !ui.filmstripOpen);
        return;
      }

      // rating / flags (library grid handles these itself when focused)
      if (!libraryFocused && currentIds.length) {
        if (/^[0-5]$/.test(key)) {
          void lib.setRating(currentIds, Number(key));
          toast.message(Number(key) ? `Rated ${"★".repeat(Number(key))}` : "Rating cleared", { duration: 900 });
          return;
        }
        const labels: Record<string, ColorLabel> = { "6": "red", "7": "yellow", "8": "green", "9": "blue" };
        if (labels[key]) {
          void lib.setLabel(currentIds, labels[key]);
          return;
        }
        if (lower === "p" || lower === "x" || lower === "u") {
          void lib.setFlag(currentIds, lower === "p" ? "pick" : lower === "x" ? "reject" : null);
          toast.message(lower === "p" ? "Flagged as pick" : lower === "x" ? "Flagged as rejected" : "Unflagged", { duration: 900 });
          return;
        }
      }

      if (!inDevelop) return;
      switch (true) {
        case key === "\\":
          e.preventDefault();
          dev.set("compare", dev.compare === "before" ? "off" : "before");
          return;
        case lower === "y": {
          const order: CompareMode[] = ["off", "split", "side"];
          dev.set("compare", order[(order.indexOf(dev.compare) + 1) % order.length] ?? "off");
          return;
        }
        case lower === "z":
          dev.setView(dev.view.zoom === "fit" ? { zoom: 1 } : { zoom: "fit" });
          return;
        case lower === "j":
          dev.set("clipping", !dev.clipping);
          return;
        case lower === "r":
          dev.setTool("crop");
          return;
        case lower === "q":
          dev.setTool("heal");
          return;
        case lower === "k":
          dev.setTool("brush");
          return;
        case lower === "m":
          dev.setTool(e.shiftKey ? "radial" : "linear");
          return;
        case lower === "w":
          dev.setTool("wb");
          return;
        case lower === "t":
          dev.setTool("tat");
          return;
        case lower === "o":
          dev.set("showMaskOverlay", !dev.showMaskOverlay);
          return;
        case key === "Escape":
          if (dev.ghost) dev.rejectGhost();
          else if (dev.tool !== "none") dev.set("tool", "none");
          else if (dev.compare !== "off") dev.set("compare", "off");
          return;
        case key === "ArrowRight" || key === "ArrowLeft": {
          const vis = visiblePhotos(lib);
          const i = vis.findIndex(p => p.id === dev.photoId);
          const n = vis[i + (key === "ArrowRight" ? 1 : -1)];
          if (n) {
            e.preventDefault();
            navigate(`/develop/${n.id}`);
          }
          return;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [location, navigate]);
}

export function CheatSheet() {
  const open = useUi(s => s.cheatSheetOpen);
  const set = useUi(s => s.set);
  return (
    <Dialog open={open} onOpenChange={v => set("cheatSheetOpen", v)}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
        </DialogHeader>
        <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {SHORTCUTS.map(g => (
            <div key={g.group}>
              <div className="mb-1 text-[10px] font-medium uppercase tracking-[0.1em] text-primary">{g.group}</div>
              <dl className="space-y-0.5">
                {g.items.map(([k, d]) => (
                  <div key={k} className="flex items-center justify-between gap-3 text-[12px]">
                    <dt className="text-muted-foreground">{d}</dt>
                    <dd>
                      <kbd className="rounded border border-border bg-secondary px-1.5 py-px font-mono text-[10px]">{k}</kbd>
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
