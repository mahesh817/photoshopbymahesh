/** LumaAI wordmark: an aperture-crescent mark plus mono-spaced letterforms. */
import { cn } from "@/lib/utils";

export function LumaMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("size-5", className)} aria-hidden="true">
      <circle cx="16" cy="16" r="13" fill="none" stroke="currentColor" strokeWidth="2.2" opacity="0.35" />
      <path d="M16 3a13 13 0 0 1 0 26a9 9 0 0 0 0-26z" fill="var(--luma-amber, #E8A33D)" />
      <circle cx="16" cy="16" r="3.2" fill="currentColor" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 select-none", className)}>
      <LumaMark />
      <span className="font-sans text-[13px] font-semibold tracking-[0.18em]">
        LUMA<span className="text-primary">AI</span>
      </span>
    </span>
  );
}
