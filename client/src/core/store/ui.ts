/** Global UI state: dialogs and panel layout shared across modules. */
import { create } from "zustand";

export type Module = "library" | "develop";

interface UiState {
  exportOpen: boolean;
  exportIds: string[];
  cheatSheetOpen: boolean;
  catalogOpen: boolean;
  syncOpen: boolean;
  /** photo ids that the sync dialog should write to */
  syncIds: string[];
  leftOpen: boolean;
  rightOpen: boolean;
  filmstripOpen: boolean;
  leftWidth: number;
  rightWidth: number;
  tourOpen: boolean;
  openExport(ids: string[]): void;
  openSync(ids: string[]): void;
  set<K extends keyof UiState>(k: K, v: UiState[K]): void;
}

const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem("luma.layout") ?? "{}") as Partial<UiState>;
  } catch {
    return {};
  }
})();

export const useUi = create<UiState>((set, get) => ({
  exportOpen: false,
  exportIds: [],
  cheatSheetOpen: false,
  catalogOpen: false,
  syncOpen: false,
  syncIds: [],
  leftOpen: saved.leftOpen ?? true,
  rightOpen: saved.rightOpen ?? true,
  filmstripOpen: saved.filmstripOpen ?? true,
  leftWidth: saved.leftWidth ?? 248,
  rightWidth: saved.rightWidth ?? 300,
  tourOpen: false,
  openExport(ids) {
    set({ exportOpen: true, exportIds: ids });
  },
  openSync(ids) {
    set({ syncOpen: true, syncIds: ids });
  },
  set(k, v) {
    set({ [k]: v } as Partial<UiState>);
    const s = get();
    localStorage.setItem(
      "luma.layout",
      JSON.stringify({ leftOpen: s.leftOpen, rightOpen: s.rightOpen, filmstripOpen: s.filmstripOpen, leftWidth: s.leftWidth, rightWidth: s.rightWidth })
    );
  },
}));
