import { useEffect, useState } from "react";
import { runGolden, type GoldenResult } from "@/core/engine/golden";

declare global {
  interface Window {
    __golden?: { done: boolean; error?: string; caps?: unknown; results?: GoldenResult[] };
  }
}

/** Developer page: runs the shader golden suite (used by tests/golden/run_golden.py). */
export default function GoldenPage() {
  const [results, setResults] = useState<GoldenResult[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    window.__golden = { done: false };
    runGolden()
      .then(r => {
        setResults(r.results);
        window.__golden = { done: true, caps: r.caps, results: r.results };
      })
      .catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : String(e);
        setError(msg);
        window.__golden = { done: true, error: msg };
      });
  }, []);
  return (
    <div className="min-h-screen bg-background p-6 font-mono text-xs text-foreground">
      <h1 className="mb-4 text-sm">Shader golden suite</h1>
      {error && <p className="text-destructive">{error}</p>}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3">
        {results.map(r => (
          <figure key={r.name} className="border border-border p-2">
            {r.png && <img src={r.png} alt={r.name} className="w-full" />}
            <figcaption className={r.ok ? "text-muted-foreground" : "text-destructive"}>
              {r.ok ? "PASS" : "FAIL"} · {r.stage} · {r.name}
              {r.error && <div>{r.error}</div>}
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}
