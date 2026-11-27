import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

// Mirrors the old .badge / .badge-ok / .badge-warn / .badge-update / .badge-danger / .badge-accent rules: tinted fill + 1px semantic border
const badgeVariants = cva(
  "inline-flex h-6 items-center gap-[0.3125rem] whitespace-nowrap rounded-sm border px-2 text-(length:--text-xs) font-medium leading-none",
  {
    variants: {
      variant: {
        neutral:
          "border-(color:--border-strong) bg-[oklch(1_0_0/0.05)] text-muted-foreground",
        ok: "border-[oklch(0.78_0.13_155/0.28)] bg-[oklch(0.78_0.13_155/0.11)] text-success",
        warn: "border-[oklch(0.78_0.15_65/0.28)] bg-[oklch(0.78_0.15_65/0.11)] text-warning",
        update: "border-[oklch(0.8_0.11_215/0.28)] bg-[oklch(0.8_0.11_215/0.11)] text-info",
        danger: "border-[oklch(0.68_0.19_25/0.3)] bg-[oklch(0.68_0.19_25/0.11)] text-destructive",
        accent: "border-[oklch(0.951_0.21_116.3/0.28)] bg-[oklch(0.951_0.21_116.3/0.1)] text-primary",
      },
    },
    defaultVariants: { variant: "neutral" },
  },
);

export function Badge({
  className,
  variant,
  ...props
}: ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return (
    <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { badgeVariants };
