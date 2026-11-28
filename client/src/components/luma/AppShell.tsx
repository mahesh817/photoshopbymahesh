/**
 * Application frame: top bar (wordmark, module switcher, export, theme,
 * help), global dialogs, startup hooks, sample-photo loader and the
 * first-run onboarding tour.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import { HelpCircle, Moon, Sun, Upload, UserRound, WifiOff } from "lucide-react";
import { Wordmark } from "./Wordmark";
import { CheatSheet, useGlobalShortcuts } from "./shortcuts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useTheme } from "@/contexts/ThemeContext";
import { cn } from "@/lib/utils";
import { useLibrary } from "@/core/store/library";
import { useDevelop } from "@/core/store/develop";
import { useUi } from "@/core/store/ui";
import { hookThumbnails } from "@/core/engine/session";
import { hookTaste } from "@/core/ai/assist";
import { getSetting, setSetting, requestPersistence } from "@/core/db/db";
import { ExportDialog } from "@/components/export/ExportDialog";
import { ExportQueue } from "@/components/export/ExportQueue";
import { SyncSettingsDialog } from "@/components/library/SyncSettingsDialog";

export const SAMPLE_PHOTOS = [
  { url: `${import.meta.env.BASE_URL}samples/sample-coast.jpg`, name: "luma-sample-coast.jpg" },
];

export async function importSamples(): Promise<string | null> {
  const t = toast.loading("Downloading sample photos…");
  try {
    const files: File[] = [];
    for (const s of SAMPLE_PHOTOS) {
      const res = await fetch(s.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      if (!blob.type.startsWith("image/")) throw new Error("sample host returned a non-image response");
      files.push(new File([blob], s.name, { type: "image/jpeg", lastModified: Date.now() }));
    }
    await useLibrary.getState().importFiles(files, "Samples");
    toast.success("Sample photos imported", { id: t });
    const lib = useLibrary.getState();
    const first = lib.photos.find(p => p.fileName === SAMPLE_PHOTOS[0].name);
    return first?.id ?? null;
  } catch (e) {
    toast.error(`Could not load samples: ${e instanceof Error ? e.message : "network error"}`, { id: t });
    return null;
  }
}

const TOUR = [
  { title: "Welcome to LumaAI", body: "A non-destructive photo editor that runs in your browser. Originals never leave your device — edits are a small JSON recipe you can undo at any time." },
  { title: "Library", body: "Drop photos or folders anywhere (JPEG, PNG, WebP, HEIC where supported, and most camera RAW files). Rate with 0–5, flag with P / X, and build collections or smart collections." },
  { title: "Develop", body: "Press D to edit. Every slider supports double-click to reset, Shift for fine control and Alt for a clipping preview. Press \\ for before/after and ? for all shortcuts." },
  { title: "AI suggests, you decide", body: "Auto enhance, preset recommendations, natural-language edits and AI masks appear as a ghost edit. Review the why, dial the amount, then accept or reject. Cloud AI only receives a small preview." },
];

function Tour() {
  const open = useUi(s => s.tourOpen);
  const set = useUi(s => s.set);
  const [step, setStep] = useState(0);
  const [, navigate] = useLocation();
  const close = () => {
    set("tourOpen", false);
    void setSetting("onboarded", true);
  };
  const s = TOUR[step];
  return (
    <Dialog open={open} onOpenChange={v => (v ? set("tourOpen", true) : close())}>
      <DialogContent className="max-w-md" data-testid="tour">
        <DialogHeader>
          <div className="mb-1 text-[10px] font-medium uppercase tracking-[0.14em] text-primary">
            Step {step + 1} of {TOUR.length}
          </div>
          <DialogTitle>{s.title}</DialogTitle>
          <DialogDescription className="leading-relaxed">{s.body}</DialogDescription>
        </DialogHeader>
        <div className="flex gap-1">
          {TOUR.map((_, i) => (
            <span key={i} className={cn("h-0.5 flex-1 rounded", i <= step ? "bg-primary" : "bg-secondary")} />
          ))}
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="ghost" size="sm" onClick={close}>
            Skip
          </Button>
          <div className="flex gap-2">
            {step === TOUR.length - 1 ? (
              <>
                <Button variant="secondary" size="sm" onClick={close}>
                  Start empty
                </Button>
                <Button
                  size="sm"
                  onClick={async () => {
                    close();
                    const id = await importSamples();
                    if (id) navigate(`/develop/${id}`);
                  }}
                  data-testid="tour-sample"
                >
                  Open a sample photo
                </Button>
              </>
            ) : (
              <Button size="sm" onClick={() => setStep(step + 1)}>
                Next
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TopBar() {
  const [location] = useLocation();
  const { theme, toggleTheme } = useTheme();
  const activeId = useLibrary(s => s.activeId);
  const selection = useLibrary(s => s.selection);
  const photoId = useDevelop(s => s.photoId);
  const openExport = useUi(s => s.openExport);
  const setUi = useUi(s => s.set);
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", on);
    };
  }, []);
  const byId = useLibrary(s => s.byId);
  useEffect(() => {
    if (photoId) localStorage.setItem("luma.lastPhoto", photoId);
  }, [photoId]);
  const inDevelop = location.startsWith("/develop");
  const last = localStorage.getItem("luma.lastPhoto");
  const developId = inDevelop ? photoId : activeId ?? selection[0] ?? photoId ?? (last && byId.has(last) ? last : null);
  const exportIds = inDevelop && photoId ? [photoId] : selection.length ? selection : activeId ? [activeId] : [];

  const tab = (href: string | null, label: string, active: boolean, key: string) =>
    href ? (
      <Link
        href={href}
        className={cn("relative px-3 py-1 text-[12px] tracking-wide transition-colors", active ? "text-foreground" : "text-muted-foreground hover:text-foreground")}
        aria-current={active ? "page" : undefined}
      >
        {label}
        <kbd className="ml-1.5 hidden font-mono text-[9px] text-muted-foreground/70 lg:inline">{key}</kbd>
        {active && <span className="absolute inset-x-3 -bottom-[9px] h-0.5 rounded bg-primary" />}
      </Link>
    ) : (
      <span className="px-3 py-1 text-[12px] text-muted-foreground/40" title="Select a photo first">
        {label}
      </span>
    );

  return (
    <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
      <Link href="/" aria-label="LumaAI home">
        <Wordmark />
      </Link>
      <nav className="ml-6 flex items-center" aria-label="Modules">
        {tab("/", "Library", location === "/", "G")}
        {tab(developId ? `/develop/${developId}` : null, "Develop", inDevelop, "D")}
        {tab("/taste", "Taste", location === "/taste", "")}
      </nav>
      <div className="ml-auto flex items-center gap-1">
        {!online && (
          <span className="mr-2 flex items-center gap-1 text-[11px] text-muted-foreground" title="Offline: editing works, cloud AI falls back to on-device rules">
            <WifiOff className="size-3.5" /> Offline
          </span>
        )}
        <Button size="sm" variant="ghost" className="h-7 gap-1.5 text-[12px]" disabled={!exportIds.length} onClick={() => openExport(exportIds)} data-testid="export-button">
          <Upload className="size-3.5" /> Export{exportIds.length > 1 ? ` (${exportIds.length})` : ""}
        </Button>
        <Button size="icon" variant="ghost" className="size-7" onClick={() => setUi("cheatSheetOpen", true)} aria-label="Keyboard shortcuts">
          <HelpCircle className="size-4" />
        </Button>
        <Button size="icon" variant="ghost" className="size-7" onClick={() => setUi("tourOpen", true)} aria-label="Show tour">
          <UserRound className="size-4" />
        </Button>
        {toggleTheme && (
          <Button size="icon" variant="ghost" className="size-7" onClick={toggleTheme} aria-label="Toggle light / dark theme">
            {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </Button>
        )}
      </div>
    </header>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  useGlobalShortcuts();
  const [, navigate] = useLocation();
  useEffect(() => {
    hookThumbnails();
    hookTaste();
    void useLibrary.getState().load();
    void requestPersistence();
    void getSetting<boolean>("onboarded", false).then(done => {
      if (!done && !navigator.webdriver) useUi.getState().set("tourOpen", true);
    });
    const onSample = () => {
      void importSamples().then(id => id && navigate(`/develop/${id}`));
    };
    window.addEventListener("luma:sample", onSample);
    return () => window.removeEventListener("luma:sample", onSample);
  }, [navigate]);
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <TopBar />
      <main className="min-h-0 flex-1">{children}</main>
      <ExportDialog />
      <ExportQueue />
      <SyncSettingsDialog />
      <CheatSheet />
      <Tour />
    </div>
  );
}
