import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";

// Native radios kept on purpose (accent-color look of .radio-row in base.css)
export function RadioGroup({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="radio-group"
      role="radiogroup"
      className={cn("flex flex-col gap-(--space-2)", className)}
      {...props}
    />
  );
}

export function RadioGroupItem({
  className,
  children,
  ...props
}: Omit<ComponentProps<"input">, "type">) {
  return (
    <label
      data-slot="radio-group-item"
      className={cn(
        "flex min-h-(--row-sm) cursor-pointer items-center gap-(--space-3) rounded-md border border-border px-3.5 text-(length:--text-sm) [transition:border-color_var(--dur)_var(--ease),background-color_var(--dur)_var(--ease)] hover:not-has-checked:bg-accent has-checked:border-[oklch(0.951_0.21_116.3/0.45)] has-checked:bg-[oklch(0.951_0.21_116.3/0.04)]",
        className,
      )}
    >
      <input type="radio" className="m-0 size-4 cursor-pointer accent-primary" {...props} />
      <span>{children}</span>
    </label>
  );
}
