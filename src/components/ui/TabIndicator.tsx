import { motion } from "framer-motion";
import { cn } from "../../lib/utils";

const TAB_TRANSITION = {
  duration: 0.22,
  ease: [0.16, 1, 0.3, 1] as const,
};

interface TabIndicatorProps {
  layoutId: string;
  className?: string;
}

export function TabIndicator({ layoutId, className }: TabIndicatorProps) {
  return (
    <motion.span
      layoutId={layoutId}
      className={cn("tab-indicator", className)}
      aria-hidden="true"
      transition={TAB_TRANSITION}
    />
  );
}
