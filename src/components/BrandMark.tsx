import { cn } from "@/lib/utils";

/** The Flux mark. Same artwork as the favicon and app icons (public/icon.svg). */
export function BrandMark({ className }: { className?: string }) {
  return <img src="/icon.svg" alt="Flux" draggable={false} className={cn("w-9 h-9 select-none flex-shrink-0", className)} />;
}
