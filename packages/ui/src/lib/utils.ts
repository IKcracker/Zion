import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Merge Tailwind classes; later classes win (shadcn/ui convention). */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Props for a box that scrolls sideways (a wide table or code block on a narrow screen). Without
 * them a keyboard user cannot scroll it: it needs to take focus, and a name to announce when it
 * does (WCAG 2.1.1). Spread onto the element that has the overflow.
 */
export function scrollRegion(label: string) {
  return { role: "region", "aria-label": label, tabIndex: 0 } as const;
}
