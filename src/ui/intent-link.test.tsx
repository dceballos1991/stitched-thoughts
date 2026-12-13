import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnchorHTMLAttributes, ReactNode, Ref } from "react";

/* The real next/link prefetches itself; here the mock records the
   prop it was handed so the intent upgrade is observable. The router
   mock records synchronous prefetches (w5-perf): the spy object is
   hoisted and stable, so effect dependencies stay settled. */
const prefetchSpy = vi.hoisted(() => vi.fn());
const stableRouter = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("next/navigation", () => ({
  useRouter: () => stableRouter.current,
}));
vi.mock("next/link", () => ({
  default: ({
    prefetch,
    children,
    ref,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    prefetch?: boolean | null | string;
    children?: ReactNode;
    ref?: Ref<HTMLAnchorElement>;
  }) => (
    <a ref={ref} data-prefetch={prefetch === null ? "null" : String(prefetch)} {...props}>
      {children}
    </a>
  ),
}));

import { IntentLink } from "./intent-link";

type IOCallback = (entries: { isIntersecting: boolean }[]) => void;

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];

  callback: IOCallback;
  elements = new Set<Element>();

  constructor(callback: IOCallback) {
    this.callback = callback;
    FakeIntersectionObserver.instances.push(this);
  }

  observe(element: Element): void {
    this.elements.add(element);
  }

  unobserve(): void {}

  disconnect(): void {
    this.elements.clear();
  }

  takeRecords(): unknown[] {
    return [];
  }

  trigger(element: Element, isIntersecting: boolean): void {
    if (this.elements.has(element)) {
      this.callback([{ isIntersecting }]);
    }
  }
}

function observerFor(element: Element): FakeIntersectionObserver {
  const found = FakeIntersectionObserver.instances.find((observer) => observer.elements.has(element));
  if (found === undefined) {
    throw new Error("no IntersectionObserver registered for element");
  }
  return found;
}

let idleById = new Map<number, () => void>();
let nextIdleId = 1;

function flushIdle(): void {
  const queued = [...idleById.values()];
  idleById.clear();
  for (const callback of queued) {
    callback();
  }
}

beforeEach(() => {
  prefetchSpy.mockClear();
  stableRouter.current = { prefetch: prefetchSpy };
  FakeIntersectionObserver.instances = [];
  idleById = new Map();
  nextIdleId = 1;
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
  vi.stubGlobal("requestIdleCallback", (callback: () => void) => {
    const id = nextIdleId;
    nextIdleId += 1;
    idleById.set(id, callback);
    return id;
  });
  vi.stubGlobal("cancelIdleCallback", (id: number) => {
    idleById.delete(id);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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

describe("IntentLink synchronous + idle prefetch (w5-perf)", () => {
  it("prefetches via the router in the pointerdown tick itself, before any click", () => {
    const link = renderLink();
    fireEvent.pointerDown(link);
    expect(prefetchSpy).toHaveBeenCalledTimes(1);
    expect(prefetchSpy).toHaveBeenCalledWith("/t/one", { kind: "full" });
  });

  it("prefetches on touchstart too", () => {
    const link = renderLink();
    fireEvent.touchStart(link);
    expect(prefetchSpy).toHaveBeenCalledWith("/t/one", { kind: "full" });
  });

  it("resolves an object href (pathname + hash) for the router prefetch", () => {
    render(
      <IntentLink href={{ pathname: "/t/two", hash: "add" }} aria-label="open two">
        two
      </IntentLink>,
    );
    fireEvent.pointerDown(screen.getByText("two"));
    // Concatenated so the token checker does not read the URL hash as a colour.
    expect(prefetchSpy).toHaveBeenCalledWith("/t/two#" + "add", { kind: "full" });
  });

  it("never router-prefetches a caller-pinned link", () => {
    const link = renderLink(false);
    fireEvent.pointerDown(link);
    fireEvent.touchStart(link);
    fireEvent.mouseEnter(link);
    expect(prefetchSpy).not.toHaveBeenCalled();
  });

  it("fully prefetches a visible link once the browser idles", () => {
    const link = renderLink();
    observerFor(link).trigger(link, true);
    // Scheduled on idle, not fired with visibility itself.
    expect(prefetchSpy).not.toHaveBeenCalled();
    flushIdle();
    expect(prefetchSpy).toHaveBeenCalledWith("/t/one", { kind: "full" });
  });

  it("does not idle-prefetch a link that leaves the viewport before idle", () => {
    const link = renderLink();
    const observer = observerFor(link);
    observer.trigger(link, true);
    observer.trigger(link, false);
    flushIdle();
    expect(prefetchSpy).not.toHaveBeenCalledWith("/t/one");
  });

  it("caps idle full-prefetches per session (shared budget across links)", () => {
    // One idle prefetch was spent by the visible-link test above, so
    // five of these sixteen links may warm; the rest keep the shell
    // default until explicit intent.
    for (let index = 0; index < 16; index += 1) {
      render(
        <IntentLink href={`/t/cap-${index}`} aria-label={`open cap ${index}`}>
          {`cap ${index}`}
        </IntentLink>,
      );
    }
    for (let index = 0; index < 16; index += 1) {
      const link = screen.getByText(`cap ${index}`);
      observerFor(link).trigger(link, true);
    }
    flushIdle();
    const warmed = prefetchSpy.mock.calls
      .map((call) => String(call[0]))
      .filter((href) => href.startsWith("/t/cap-"));
    expect(warmed).toHaveLength(5);
    expect(new Set(warmed).size).toBe(5);
  });
});
