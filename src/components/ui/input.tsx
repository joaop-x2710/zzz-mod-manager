import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";

// Mirrors the old .field / .tactical-input rules
export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      data-slot="input"
      className={cn(
        "min-h-(--control-md) w-full rounded-md border border-input bg-[oklch(1_0_0/0.025)] px-3 text-(length:--text-md) text-foreground [transition:border-color_var(--dur)_var(--ease),box-shadow_var(--dur)_var(--ease)] placeholder:text-(color:--subtle-foreground) hover:border-(color:--border-strong) focus:border-[oklch(0.951_0.21_116.3/0.6)] focus:shadow-[0_0_0_3px_oklch(0.951_0.21_116.3/0.15)] focus:outline-none",
        className,
      )}
      {...props}
    />
  );
}
