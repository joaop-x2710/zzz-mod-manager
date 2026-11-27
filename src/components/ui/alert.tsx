import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

// Mirrors .banner / .banner-warn / .banner-info in base.css
const alertVariants = cva(
  "flex min-h-(--row-sm) items-center justify-between gap-(--space-3) border-b border-border px-(--space-4) py-(--space-2) text-(length:--text-sm)",
  {
    variants: {
      variant: {
        warn: "border-l-3 border-l-warning bg-[oklch(0.78_0.15_65/0.08)] text-warning",
        info: "border-l-3 border-l-info bg-[oklch(0.8_0.11_215/0.08)] text-foreground",
      },
    },
    defaultVariants: { variant: "warn" },
  },
);

export function Alert({
  className,
  variant,
  ...props
}: ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return (
    <div data-slot="alert" className={cn(alertVariants({ variant }), className)} {...props} />
  );
}
