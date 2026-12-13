import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AnchorHTMLAttributes, ReactNode } from "react";

/* The real next/link prefetches itself; here the mock records the
   prop it was handed so the intent upgrade is observable. */
vi.mock("next/link", () => ({
  default: ({
    prefetch,
    children,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    prefetch?: boolean | null | string;
    children?: ReactNode;
  }) => (
    <a data-prefetch={prefetch === null ? "null" : String(prefetch)} {...props}>
      {children}
    </a>
  ),
}));

import { IntentLink } from "./intent-link";

afterEach(() => cleanup());

function renderLink(pinned?: boolean) {
  render(
    <IntentLink href="/t/one" prefetch={pinned} aria-label="open thread">
      read
    </IntentLink>,
  );
  return screen.getByText("read");
}

describe("IntentLink (perf-nav P5)", () => {
  it("keeps the viewport default until intent, then upgrades to a full prefetch on hover", () => {
    const link = renderLink();
    expect(link.getAttribute("data-prefetch")).toBe("null");
    fireEvent.mouseEnter(link);
    expect(link.getAttribute("data-prefetch")).toBe("true");
  });

  it("upgrades on focus, pointerdown and touchstart too", () => {
    const focusLink = renderLink();
    fireEvent.focus(focusLink);
    expect(focusLink.getAttribute("data-prefetch")).toBe("true");
  });

  it("upgrades on pointerdown (touch has no hover)", () => {
    const link = renderLink();
    fireEvent.pointerDown(link);
    expect(link.getAttribute("data-prefetch")).toBe("true");
  });

  it("upgrades on touchstart", () => {
    const link = renderLink();
    fireEvent.touchStart(link);
    expect(link.getAttribute("data-prefetch")).toBe("true");
  });

  it("never overrides a caller-pinned prefetch", () => {
    const link = renderLink(false);
    expect(link.getAttribute("data-prefetch")).toBe("false");
    fireEvent.mouseEnter(link);
    fireEvent.pointerDown(link);
    expect(link.getAttribute("data-prefetch")).toBe("false");
  });
});
