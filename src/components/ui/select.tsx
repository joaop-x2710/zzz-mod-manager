import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";

// Native select (shadcn "native-select" pattern), mirrors the old .tactical-select rule
export function Select({ className, children, ...props }: ComponentProps<"select">) {
  return (
    <div data-slot="select-wrapper" className={cn("relative", className)}>
      <select
        data-slot="select"
        className="w-full min-h-(--control-md) cursor-pointer appearance-none rounded-md border border-input bg-[oklch(1_0_0/0.025)] pr-8 pl-3 text-(length:--text-md) text-foreground [transition:border-color_var(--dur)_var(--ease),box-shadow_var(--dur)_var(--ease)] hover:border-(color:--border-strong) focus:border-[oklch(0.951_0.21_116.3/0.6)] focus:shadow-[0_0_0_3px_oklch(0.951_0.21_116.3/0.15)] focus:outline-none [&_option]:bg-popover [&_option]:text-foreground"
        {...props}
      >
        {children}
      </select>
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        className="pointer-events-none absolute top-1/2 right-2 size-4 -translate-y-1/2"
      >
        <path d="m6 8 4 4 4-4" fill="none" stroke="#a1a1aa" strokeWidth="1.6" />
      </svg>
    </div>
  );
}
