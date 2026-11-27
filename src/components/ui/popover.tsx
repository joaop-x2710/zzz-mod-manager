import { useLayoutEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Popover as PopoverPrimitive } from "radix-ui";
import { cn } from "../../lib/utils";

const ease = [0.16, 1, 0.3, 1] as const;

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;

// Topbar popovers all open at one spot: top right, just under the topbar even when it wraps
export function PopoverTopbarAnchor() {
  return (
    <PopoverPrimitive.Anchor className="pointer-events-none fixed end-4 top-[calc(var(--topbar-bottom,var(--topbar-h))+0.375rem)] size-0" />
  );
}

interface PopoverContentProps
  extends Omit<ComponentProps<typeof PopoverPrimitive.Content>, "asChild" | "forceMount"> {
  open: boolean;
}

// Mirrors the old native popover="auto" .pop: focus stays put on open, Tab never dismisses,
// and closing only returns focus to the trigger when focus was inside.
export function PopoverContent({
  open,
  ref,
  className,
  children,
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: PopoverContentProps) {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const focusWasInsideRef = useRef(false);

  useLayoutEffect(() => {
    if (!open) focusWasInsideRef.current = !!contentRef.current?.contains(document.activeElement);
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <PopoverPrimitive.Portal key="popover" forceMount>
          <PopoverPrimitive.Content
            asChild
            forceMount
            side="bottom"
            align="end"
            sideOffset={0}
            avoidCollisions={false}
            onOpenAutoFocus={(e) => {
              onOpenAutoFocus?.(e);
              if (e.defaultPrevented) return;
              e.preventDefault();
              (e.currentTarget as HTMLElement).focus();
            }}
            onCloseAutoFocus={(e) => {
              onCloseAutoFocus?.(e);
              if (!focusWasInsideRef.current) e.preventDefault();
            }}
            onFocusOutside={(e) => e.preventDefault()}
            {...props}
          >
            <motion.div
              ref={(el: HTMLDivElement | null) => {
                contentRef.current = el;
                if (typeof ref === "function") ref(el);
                else if (ref) ref.current = el;
              }}
              className={cn(
                "z-90 m-0 max-h-[calc(100dvh_-_var(--topbar-bottom,var(--topbar-h))_-_1.5rem)] w-[min(26rem,calc(100vw_-_2rem))] origin-top-right overflow-auto rounded-lg border border-(color:--border-strong) bg-popover p-0 text-foreground shadow-[var(--shadow-pop),var(--edge)] focus:outline-none",
                className,
              )}
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1, transition: { duration: 0.2, ease } }}
              exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.16, ease } }}
            >
              {children}
            </motion.div>
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      )}
    </AnimatePresence>
  );
}

// Mirrors .pop-head
export function PopoverHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-(--space-2) border-b border-border py-2.5 pr-3 pl-4">
      <h2 className="flex-1 text-(length:--text-md) font-semibold">{title}</h2>
      {children}
    </div>
  );
}
