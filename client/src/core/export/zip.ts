import { zip } from "fflate";

export function buildZip(
  files: { name: string; data: Uint8Array }[],
  onProgress?: (p: number) => void,
): Promise<Blob> {
  onProgress?.(0);
  return new Promise<Blob>((resolve, reject) => {
    const entries: Record<string, Uint8Array> = {};
    for (const file of files) entries[file.name] = file.data;
    zip(entries, { level: 0 }, (error, data) => {
      if (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      onProgress?.(1);
      resolve(new Blob([data], { type: "application/zip" }));
    });
  });
}

export function downloadBlob(blob: Blob, filename: string): void {
  if (typeof document === "undefined") throw new Error("Blob downloads require a browser document");
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
