import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

// Mirrors .btn / .btn-primary / .btn-ghost / .btn-danger / .btn-destructive from base.css
const buttonVariants = cva(
  "relative inline-flex items-center justify-center gap-(--space-2) whitespace-nowrap rounded-md border border-border bg-[oklch(1_0_0/0.03)] font-medium text-foreground cursor-pointer [transition:background-color_var(--dur)_var(--ease),border-color_var(--dur)_var(--ease),color_var(--dur)_var(--ease),box-shadow_var(--dur)_var(--ease),scale_var(--dur-fast)_ease-out] active:scale-97 disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45",
  {
    variants: {
      variant: {
        default:
          "border-[oklch(0.951_0.21_116.3/0.4)] bg-primary font-semibold text-primary-foreground hover:border-[oklch(0.97_0.19_116.3/0.75)] hover:bg-(--primary-hover) hover:shadow-[0_0_0_1px_oklch(0.951_0.21_116.3/0.35),0_0_16px_-4px_oklch(0.951_0.21_116.3/0.45)]",
        outline: "hover:border-(color:--border-strong) hover:bg-(--accent-strong)",
        secondary:
          "border-(color:--border-strong) bg-[oklch(1_0_0/0.075)] font-medium text-foreground hover:border-[oklch(1_0_0/0.24)] hover:bg-[oklch(1_0_0/0.12)]",
        danger:
          "border-[oklch(0.68_0.19_25/0.3)] bg-[oklch(0.68_0.19_25/0.06)] text-destructive hover:border-[oklch(0.68_0.19_25/0.55)] hover:bg-[oklch(0.68_0.19_25/0.14)]",
        ghost:
          "border-transparent bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
        destructive:
          "border-transparent bg-[oklch(0.6_0.2_25)] font-semibold text-[oklch(0.98_0_0)] hover:bg-[oklch(0.55_0.2_25)]",
      },
      size: {
        default: "min-h-(--control-md) px-3.5 text-(length:--text-md)",
        sm: "min-h-(--control-sm) px-3 text-(length:--text-sm)",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export function Button({
  className,
  variant,
  size,
  type = "button",
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return (
    <button
      data-slot="button"
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { buttonVariants };
