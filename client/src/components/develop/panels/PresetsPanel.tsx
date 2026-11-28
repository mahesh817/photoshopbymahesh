import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Download, FilePlus, Pencil, Star, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { EDIT_GROUPS, GROUP_LABELS, type EditGroup } from "@shared/editSchema";
import { useDevelop } from "@/core/store/develop";
import { BUILTIN_PRESETS } from "@/core/presets/builtins";
import { applyPreset, presetFromStack } from "@/core/presets/applyPreset";
import { exportPresetsJson, importPresetsJson } from "@/core/presets/presetIO";
import { parseCubeLut } from "@/core/presets/cube";
import { importLightroomXmp } from "@/core/presets/xmp";
import { PRESET_CATEGORIES, type Preset, type PresetCategory } from "@/core/presets/types";
import { db, getSetting, setSetting, uid } from "@/core/db/db";
import type { LutRecord } from "@/core/db/db";
import { PanelSection } from "@/components/luma/PanelSection";
import { ParamSlider } from "@/components/luma/ParamSlider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export function PresetsPanel() {
  const stack = useDevelop(s => s.stack);
  const [amount, setAmount] = useState(100);
  const [userPresets, setUserPresets] = useState<Preset[]>([]);
  const [luts, setLuts] = useState<LutRecord[]>([]);
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [hovered, setHovered] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<PresetCategory>("User");
  const [groups, setGroups] = useState<EditGroup[]>([...EDIT_GROUPS]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const amountLoaded = useRef(false);

  const reload = () => {
    void Promise.all([db.presets.toArray(), db.luts.toArray()]).then(([presets, records]) => {
      setUserPresets(presets.filter(preset => !preset.builtIn));
      setLuts(records);
    });
  };
  useEffect(() => {
    reload();
  }, []);
  useEffect(() => {
    let alive = true;
    void getSetting("presets.amount", 100).then(value => {
      if (alive && typeof value === "number") {
        setAmount(Math.min(200, Math.max(0, value)));
        amountLoaded.current = true;
      }
    });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (amountLoaded.current) void setSetting("presets.amount", amount);
  }, [amount]);

  const allPresets = useMemo(() => [...BUILTIN_PRESETS, ...userPresets], [userPresets]);
  const groupsByCategory = useMemo(() => {
    const result = new Map<string, Preset[]>();
    const needle = query.trim().toLowerCase();
    for (const preset of allPresets) {
      if (
        needle &&
        !`${preset.name} ${preset.description} ${preset.tags.join(" ")}`
          .toLowerCase()
          .includes(needle)
      )
        continue;
      const list = result.get(preset.category) ?? [];
      list.push(preset);
      result.set(preset.category, list);
    }
    return result;
  }, [allPresets, query]);

  const clearPreview = () => {
    if (timer.current) clearTimeout(timer.current);
    setHovered(null);
    useDevelop.getState().setPreview(null);
  };
  const preview = (preset: Preset) => {
    if (timer.current) clearTimeout(timer.current);
    setHovered(preset.id);
    timer.current = setTimeout(
      () =>
        useDevelop
          .getState()
          .setPreview(applyPreset(useDevelop.getState().stack, preset, amount / 100)),
      60
    );
  };
  const apply = (preset: Preset) => {
    clearPreview();
    useDevelop
      .getState()
      .apply(
        applyPreset(useDevelop.getState().stack, preset, amount / 100),
        `Preset: ${preset.name}`
      );
  };

  const saveCurrent = async () => {
    const cleanName = name.trim();
    if (!cleanName || groups.length === 0) return;
    const preset = presetFromStack(stack, { name: cleanName, category, groups });
    await db.presets.put(preset);
    setCreateOpen(false);
    setName("");
    reload();
    toast.success(`Saved preset “${preset.name}”`);
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith(".cube")) {
        const lut = parseCubeLut(text);
        const id = uid("lut_");
        await db.luts.put({
          id,
          name: lut.title || file.name.replace(/\.cube$/i, ""),
          lut,
          createdAt: Date.now(),
        });
        const lutStack = { ...useDevelop.getState().stack, lut: { id, amount: 100 } };
        const preset = presetFromStack(lutStack, {
          name: lut.title || "Imported LUT",
          category: "User",
          groups: ["lut"],
          tags: ["lut", "cube", "imported"],
        });
        await db.presets.put(preset);
        useDevelop.getState().apply(lutStack, `LUT: ${lut.title}`);
        reload();
        toast.success(`Imported LUT “${lut.title}”`);
      } else if (file.name.toLowerCase().endsWith(".xmp")) {
        const imported = importLightroomXmp(text, file.name);
        await db.presets.put(imported.preset);
        reload();
        toast.success(
          `${imported.preset.name} imported; ${imported.unmapped.length} settings unmapped`
        );
        if (imported.unmapped.length)
          window.alert(`Unmapped Lightroom settings:\n\n${imported.unmapped.join("\n")}`);
      } else {
        const imported = importPresetsJson(text);
        if (imported.presets.length) await db.presets.bulkPut(imported.presets);
        reload();
        if (imported.errors.length) toast.error(imported.errors.join(" "));
        else
          toast.success(
            `Imported ${imported.presets.length} preset${imported.presets.length === 1 ? "" : "s"}`
          );
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const exportUserPresets = () => {
    const blob = new Blob([exportPresetsJson(userPresets)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "lumaai-presets.json";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const applyLut = (record: LutRecord) =>
    useDevelop
      .getState()
      .apply(
        { ...useDevelop.getState().stack, lut: { id: record.id, amount: 100 } },
        `LUT: ${record.name}`
      );
  const removeLut = async (record: LutRecord) => {
    await db.luts.delete(record.id);
    if (useDevelop.getState().stack.lut?.id === record.id)
      useDevelop
        .getState()
        .apply({ ...useDevelop.getState().stack, lut: null }, `Remove LUT: ${record.name}`);
    reload();
  };

  return (
    <>
      <PanelSection
        id="develop-presets"
        title="Presets"
        defaultOpen
        actions={
          <div className="flex items-center gap-0.5">
            <label
              className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              title="Import preset, XMP, or LUT"
            >
              <Upload className="size-3" />
              <input
                className="hidden"
                type="file"
                accept=".json,.xmp,.cube,application/json,text/xml"
                onChange={e => {
                  void importFile(e.target.files?.[0]);
                  e.currentTarget.value = "";
                }}
              />
            </label>
            <button
              type="button"
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={exportUserPresets}
              title="Export user presets"
              aria-label="Export user presets"
            >
              <Download className="size-3" />
            </button>
          </div>
        }
      >
        <div className="grid gap-2">
          <Input
            className="h-7 text-[11px]"
            placeholder="Search presets"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
          <ParamSlider
            label="Amount"
            value={amount}
            min={0}
            max={200}
            def={100}
            step={1}
            onChange={setAmount}
            onCommit={setAmount}
            format={value => `${Math.round(value)}%`}
          />
          <div className="max-h-[330px] overflow-y-auto rounded border border-border/70 bg-panel-2">
            {Array.from(groupsByCategory.entries()).map(([categoryName, presets]) => (
              <div key={categoryName}>
                <button
                  type="button"
                  className="flex w-full items-center gap-1 border-b border-border/60 px-2 py-1.5 text-left text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground"
                  onClick={() =>
                    setCollapsed(value => ({ ...value, [categoryName]: !value[categoryName] }))
                  }
                >
                  <ChevronDown
                    className={`size-3 transition-transform ${collapsed[categoryName] ? "-rotate-90" : ""}`}
                  />{" "}
                  {categoryName}
                  <span className="ml-auto font-mono text-[9px]">{presets.length}</span>
                </button>
                {!collapsed[categoryName] && (
                  <div className="p-1">
                    {presets.map(preset => (
                      <div
                        key={preset.id}
                        className={`group flex items-center gap-1 rounded px-1.5 py-1 hover:bg-accent ${hovered === preset.id ? "bg-accent" : ""}`}
                        onMouseEnter={() => preview(preset)}
                        onMouseLeave={clearPreview}
                      >
                        <button
                          type="button"
                          className="min-w-0 flex-1 truncate text-left text-[11px]"
                          onClick={() => apply(preset)}
                          title={preset.description}
                        >
                          {preset.name}
                        </button>
                        <Star className="size-3 text-muted-foreground opacity-40" />
                        {!preset.builtIn && (
                          <>
                            <button
                              type="button"
                              className="hidden rounded p-0.5 text-muted-foreground group-hover:block hover:text-foreground"
                              onClick={() => {
                                const next = window.prompt("Rename preset", preset.name)?.trim();
                                if (next)
                                  void db.presets.update(preset.id, { name: next }).then(reload);
                              }}
                              title="Rename"
                            >
                              <Pencil className="size-3" />
                            </button>
                            <button
                              type="button"
                              className="hidden rounded p-0.5 text-muted-foreground group-hover:block hover:text-destructive"
                              onClick={() => {
                                if (window.confirm(`Delete ${preset.name}?`))
                                  void db.presets.delete(preset.id).then(reload);
                              }}
                              title="Delete"
                            >
                              <Trash2 className="size-3" />
                            </button>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-[11px]"
            onClick={() => setCreateOpen(true)}
          >
            <FilePlus className="size-3" /> Create preset from current edits
          </Button>
        </div>
      </PanelSection>
      <PanelSection id="develop-luts" title="LUTs" defaultOpen={false}>
        {luts.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">
            Import a .cube file to build a reusable LUT preset.
          </p>
        ) : (
          <div className="grid gap-1">
            {luts.map(record => (
              <div key={record.id} className="grid grid-cols-[1fr_auto] items-center gap-1">
                <button
                  type="button"
                  className="truncate text-left text-[11px] hover:text-primary"
                  onClick={() => applyLut(record)}
                >
                  {record.name}
                </button>
                <button
                  type="button"
                  className="rounded p-1 text-muted-foreground hover:text-destructive"
                  onClick={() => {
                    void removeLut(record);
                  }}
                  title="Remove LUT"
                  aria-label={`Remove ${record.name}`}
                >
                  <Trash2 className="size-3" />
                </button>
                {stack.lut?.id === record.id && (
                  <ParamSlider
                    label="Amount"
                    value={stack.lut.amount}
                    min={0}
                    max={100}
                    def={100}
                    onChange={value =>
                      useDevelop.getState().update(current => {
                        if (current.lut?.id === record.id) current.lut.amount = value;
                      })
                    }
                    onCommit={value => {
                      useDevelop.getState().update(current => {
                        if (current.lut?.id === record.id) current.lut.amount = value;
                      });
                      useDevelop.getState().commit(`LUT amount: ${record.name}`);
                    }}
                    format={value => `${Math.round(value)}%`}
                  />
                )}
              </div>
            ))}
          </div>
        )}
      </PanelSection>
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md border-border bg-panel text-foreground">
          <DialogHeader>
            <DialogTitle className="text-sm">Create preset</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 text-[11px]">
            <Input placeholder="Preset name" value={name} onChange={e => setName(e.target.value)} />
            <select
              className="h-8 rounded border border-border bg-panel-2 px-2"
              value={category}
              onChange={e => setCategory(e.target.value as PresetCategory)}
            >
              {PRESET_CATEGORIES.map(value => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-1">
              {EDIT_GROUPS.map(group => (
                <label className="flex items-center gap-2 text-muted-foreground" key={group}>
                  <input
                    type="checkbox"
                    checked={groups.includes(group)}
                    onChange={e =>
                      setGroups(current =>
                        e.target.checked
                          ? [...current, group]
                          : current.filter(item => item !== group)
                      )
                    }
                  />{" "}
                  {GROUP_LABELS[group]}
                </label>
              ))}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={() => {
                void saveCurrent();
              }}
              disabled={!name.trim() || groups.length === 0}
            >
              Save preset
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
