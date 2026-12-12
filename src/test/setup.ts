import { vi } from "vitest";

// Feature tests render outside the App Router; files can still vi.mock this themselves.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => (typeof window === "undefined" ? "/" : window.location.pathname),
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("notFound");
  },
}));
