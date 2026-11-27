import { useEffect, useLayoutEffect, useRef, type ComponentProps } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Dialog as DialogPrimitive } from "radix-ui";
import { cn } from "../../lib/utils";

const ease = [0.16, 1, 0.3, 1] as const;

interface DialogProps
  extends Omit<ComponentProps<typeof DialogPrimitive.Content>, "asChild" | "forceMount"> {
  open: boolean;
  /** Esc, backdrop click and Cancel; Esc and backdrop are ignored while busy. */
  onCancel: () => void;
  busy?: boolean;
  overlayClassName?: string;
}

// Content sits inside the overlay so the flex centering and the framer-motion enter/exit stay as before.
export function Dialog({
  open,
  onCancel,
  busy = false,
  overlayClassName,
  className,
  children,
  ...props
}: DialogProps) {
  const contentRef = useRef<HTMLDivElement>(null);
  const previousRef = useRef<HTMLElement | null>(null);

  // Remember what had focus before Radix moves it in; there is no Trigger to return to
  useLayoutEffect(() => {
    if (open) previousRef.current = document.activeElement as HTMLElement | null;
  }, [open]);

  // Disabled buttons drop focus; keep it inside the dialog while busy
  useEffect(() => {
    if (busy) contentRef.current?.focus();
  }, [busy]);

  const blockWhileBusy = (e: Event) => {
    if (busy) e.preventDefault();
  };

  // Toasts sit above the overlay and stay clickable; using one must not dismiss the dialog
  const blockOutside = (e: Event) => {
    if (busy || (e.target instanceof Element && e.target.closest(".toasts, [data-radix-popper-content-wrapper]"))) e.preventDefault();
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && onCancel()}>
      <AnimatePresence>
        {open && (
          <DialogPrimitive.Portal key="dialog" forceMount>
            <DialogPrimitive.Overlay asChild forceMount>
              <motion.div
                className={cn(
                  "fixed inset-0 z-60 flex items-center justify-center bg-(--overlay) p-(--space-4) backdrop-blur-[4px] [html:not([data-kbd])_&_:focus-visible]:outline-none",
                  overlayClassName,
                )}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18, ease }}
              >
                <DialogPrimitive.Content
                  asChild
                  forceMount
                  aria-modal="true"
                  onEscapeKeyDown={blockWhileBusy}
                  onInteractOutside={blockOutside}
                  onCloseAutoFocus={(e) => {
                    e.preventDefault();
                    previousRef.current?.focus();
                  }}
                  {...props}
                >
                  <motion.div
                    ref={contentRef}
                    className={cn(
                      "flex max-h-[calc(100dvh_-_2*var(--space-4))] w-[min(50rem,100%)] flex-col overflow-hidden rounded-lg border border-(color:--border-strong) bg-card shadow-[var(--shadow-modal),var(--edge)] focus:outline-none",
                      className,
                    )}
                    initial={{ opacity: 0, scale: 0.97 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.97 }}
                    transition={{ duration: 0.2, ease }}
                  >
                    {children}
                  </motion.div>
                </DialogPrimitive.Content>
              </motion.div>
            </DialogPrimitive.Overlay>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </DialogPrimitive.Root>
  );
}

// Mirrors .cx-head.cx-head-plain
export function DialogHeader({ className, ...props }: ComponentProps<"header">) {
  return (
    <header
      data-slot="dialog-header"
      className={cn(
        "grid grid-cols-[minmax(0,1fr)] items-center gap-x-(--space-4) gap-y-(--space-1) border-b border-border bg-background px-(--space-5) py-(--space-4) max-md:px-(--space-4)",
        className,
      )}
      {...props}
    />
  );
}

// Mirrors .cx-title
export function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "text-(length:--text-lg) leading-[1.3] font-semibold text-foreground wrap-anywhere",
        className,
      )}
      {...props}
    />
  );
}

// Mirrors .cx-sub
export function DialogDescription({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-(length:--text-sm) text-muted-foreground", className)}
      {...props}
    />
  );
}

// Mirrors .cx-foot
export function DialogFooter({ className, ...props }: ComponentProps<"footer">) {
  return (
    <footer
      data-slot="dialog-footer"
      className={cn(
        "flex flex-wrap items-center gap-(--space-2) border-t border-border bg-background px-(--space-5) py-3.5 max-md:px-(--space-4)",
        className,
      )}
      {...props}
    />
  );
}
