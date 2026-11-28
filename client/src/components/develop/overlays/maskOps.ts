/** Helpers to create masks / components according to the current mask op. */
import { LocalAdjustSchema, MaskSchema, type EditStack, type Mask, type MaskComponent } from "@shared/editSchema";
import { uid } from "@/core/db/db";
import { useDevelop } from "@/core/store/develop";

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
export type NewComponent = DistributiveOmit<MaskComponent, "id" | "op">;

const NAMES: Record<MaskComponent["type"], string> = {
  brush: "Brush",
  linear: "Linear gradient",
  radial: "Radial gradient",
  luminance: "Luminance range",
  color: "Colour range",
  ai: "AI mask",
};

export function newMask(name: string, components: MaskComponent[] = []): Mask {
  return MaskSchema.parse({
    id: uid("m_"),
    name,
    enabled: true,
    invert: false,
    amount: 100,
    components,
    adjust: LocalAdjustSchema.parse({}),
  });
}

/**
 * Insert a component into the stack (mutating `s`): either as a new mask
 * (maskOp "new" or no active mask) or into the active mask with the op.
 * Returns [maskId, componentId].
 */
export function insertComponent(s: EditStack, comp: NewComponent, label?: string): [string, string] {
  const st = useDevelop.getState();
  const id = uid("c_");
  const active = st.activeMaskId ? s.local.find(m => m.id === st.activeMaskId) : undefined;
  if (st.maskOp === "new" || !active || active.components.length >= 8) {
    const full = { ...comp, id, op: "add" } as MaskComponent;
    const m = newMask(label ?? NAMES[comp.type], [full]);
    m.name = uniqueName(s, m.name);
    s.local.push(m);
    return [m.id, id];
  }
  const full = { ...comp, id, op: st.maskOp } as MaskComponent;
  active.components.push(full);
  return [active.id, id];
}

function uniqueName(s: EditStack, base: string): string {
  const names = new Set(s.local.map(m => m.name));
  if (!names.has(base)) return base;
  for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`;
}

export function findComponent<T extends MaskComponent["type"]>(
  s: EditStack,
  maskId: string | null,
  type: T
): Extract<MaskComponent, { type: T }>[] {
  const m = maskId ? s.local.find(x => x.id === maskId) : undefined;
  if (!m) return [];
  return m.components.filter((c): c is Extract<MaskComponent, { type: T }> => c.type === type);
}
