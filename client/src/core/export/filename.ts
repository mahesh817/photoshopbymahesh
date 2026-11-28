type FilenameContext = {
  name: string;
  seq: number;
  total: number;
  date: Date;
  rating: number;
  width: number;
  height: number;
  preset?: string;
};

function pad(value: number, length: number): string {
  return String(Math.max(0, Math.trunc(value))).padStart(length, "0");
}

function two(value: number): string {
  return pad(value, 2);
}

function sanitizeFilename(value: string): string {
  const sanitized = value
    // eslint-disable-next-line no-control-regex -- control chars are invalid in filenames
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  return sanitized || "export";
}

export function renderFilename(template: string, ctx: FilenameContext, ext: string): string {
  const date = ctx.date;
  const tokens: Record<string, string> = {
    name: ctx.name,
    seq: String(ctx.seq),
    date: `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`,
    time: `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`,
    rating: String(ctx.rating),
    w: String(Math.round(ctx.width)),
    h: String(Math.round(ctx.height)),
    preset: ctx.preset ?? "",
    total: String(ctx.total),
  };
  const rendered = template.replace(/\{(name|seq(?::(\d+))?|date|time|rating|w|h|preset|total)\}/g, (match, token: string, width: string | undefined) => {
    if (token.startsWith("seq:") && width) return pad(ctx.seq, Number(width));
    return tokens[token] ?? match;
  });
  const extension = ext.replace(/^\./, "");
  return `${sanitizeFilename(rendered)}${extension ? `.${sanitizeFilename(extension)}` : ""}`;
}

export function dedupeNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const lower = name.toLocaleLowerCase();
    if (!used.has(lower)) {
      used.add(lower);
      return name;
    }
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const extension = dot > 0 ? name.slice(dot) : "";
    let suffix = 2;
    let candidate = `${stem} (${suffix})${extension}`;
    while (used.has(candidate.toLocaleLowerCase())) {
      suffix += 1;
      candidate = `${stem} (${suffix})${extension}`;
    }
    used.add(candidate.toLocaleLowerCase());
    return candidate;
  });
}

export type { FilenameContext };
