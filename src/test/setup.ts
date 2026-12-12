import { vi } from "vitest";

// jsdom cannot navigate documents or paint a canvas, so tests that
// click real anchors (or press Enter on a result row) emit its
// "Not implemented" notices. Stop only the default document
// navigation — capture phase, propagation untouched, so every
// component handler still runs exactly as in a browser.
if (typeof document !== "undefined") {
  document.addEventListener(
    "click",
    (event) => {
      const target = event.target as Element | null;
      if (target?.closest?.("a[href]")) {
        event.preventDefault();
      }
    },
    true,
  );
  document.addEventListener("submit", (event) => event.preventDefault(), true);
}


// Feature tests render outside the App Router; files can still vi.mock this themselves.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => (typeof window === "undefined" ? "/" : window.location.pathname),
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("notFound");
  },
}));
