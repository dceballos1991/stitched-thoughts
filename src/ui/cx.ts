import { extendTailwindMerge } from "tailwind-merge";

/*
 * tailwind-merge configured for our token theme (src/styles/tokens.css), where
 * Tailwind's default scale is wiped. Without this, text-meta etc. would merge
 * as colours and last-class-wins would break at call sites.
 * Theme keys: `text` is font-size, `color` covers bg/text/border/decoration,
 * `radius` and `shadow` and `container` match the @theme tokens.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["micro", "meta", "ui", "piece", "title", "display"],
      color: [
        "paper",
        "paper-raised",
        "paper-sunken",
        "ink",
        "ink-soft",
        "ink-faint",
        "ink-ghost",
        "ink-wash",
        "rule",
        "rule-strong",
        "seal",
        "seal-ink",
        "danger",
        "scrim",
        "thread",
        "thread-1",
        "thread-2",
        "thread-3",
        "thread-4",
        "thread-5",
        "thread-6",
      ],
      radius: ["xs", "sm", "full"],
      shadow: ["sheet", "float"],
      container: ["column", "sheet"],
    },
  },
});

export function cx(...parts: Array<string | false | null | undefined>): string {
  return twMerge(...parts);
}
