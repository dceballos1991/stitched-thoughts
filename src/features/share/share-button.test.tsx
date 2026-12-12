import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Thread } from "@/domain/types";
import { Toaster } from "@/ui";
import { ShareButton } from "./index";

const thread: Thread = {
  id: "thread-1",
  form: "story",
  title: "The Night Bus",
  seed: null,
  createdAt: "2026-12-11T09:00:00.000Z",
  knottedAt: null,
  stitches: [
    {
      id: "stitch-1",
      threadId: "thread-1",
      hand: "h1",
      signature: "named",
      penName: "late_ferry",
      isMine: false,
      text: "Eleven forty, and the last passenger climbs aboard.",
      createdAt: "2026-12-11T09:00:00.000Z",
    },
  ],
};

function stubMatchMedia(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
  }));
}

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
}

function stubNativeShare(share: (data: ShareData) => Promise<void>) {
  Object.defineProperty(navigator, "share", { value: share, configurable: true });
}

function renderShare() {
  return render(
    <Toaster>
      <ShareButton thread={thread} />
    </Toaster>,
  );
}

async function openShareDialog(existingUser?: ReturnType<typeof userEvent.setup>) {
  const user = existingUser ?? userEvent.setup();
  await user.click(screen.getByRole("button", { name: "share this thread" }));
  await screen.findByText("copy link");
  return user;
}

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class IntersectionObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    },
  );
  if (typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => {};
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (navigator as { share?: unknown }).share;
  delete (navigator as { clipboard?: unknown }).clipboard;
});

describe("ShareButton", () => {
  it("renders a quiet share button and opens the sheet", async () => {
    stubMatchMedia(false);
    renderShare();
    await openShareDialog();
    expect(screen.getByText("share")).toBeTruthy();
    expect(screen.getByText("save as image")).toBeTruthy();
    expect(screen.queryByText("share...")).toBeNull();
  });

  it("keeps the sheet scrollable with close inside it, so close stays reachable on short screens", async () => {
    stubMatchMedia(false);
    renderShare();
    await openShareDialog();
    const content = document.querySelector('[data-slot="dialog-content"]') as HTMLElement;
    expect(content).not.toBeNull();
    expect(content.className).toContain("overflow-y-auto");
    expect(content.className).toContain("max-h-dvh");
    const close = screen.getByRole("button", { name: "close", hidden: true });
    expect(content.contains(close)).toBe(true);
  });

  it("shows the thread URL in a read-only selectable input (a11y#21)", async () => {
    stubMatchMedia(false);
    renderShare();
    await openShareDialog();
    const input = screen.getByLabelText("thread link") as HTMLInputElement;
    expect(input.readOnly).toBe(true);
    expect(input.value).toBe(`${window.location.origin}/t/thread-1`);
  });

  it("offers include hand marks as a checkbox, off by default", async () => {
    stubMatchMedia(false);
    renderShare();
    const user = await openShareDialog();
    const box = screen.getByRole("checkbox", { name: "include hand marks", hidden: true }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    await user.click(box);
    expect(box.checked).toBe(true);
    await user.click(box);
    expect(box.checked).toBe(false);
  });

  it("copies the thread link and confirms quietly", async () => {
    stubMatchMedia(false);
    const writeText = vi.fn(async () => {});
    renderShare();
    // user-event replaces navigator.clipboard on setup, so stub after it.
    const session = userEvent.setup();
    stubClipboard(writeText);
    const user = await openShareDialog(session);
    await user.click(screen.getByText("copy link"));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/t/thread-1`);
    expect(await screen.findByText("link copied.")).toBeTruthy();
  });

  it("maps a clipboard failure to copy, never the raw message", async () => {
    stubMatchMedia(false);
    renderShare();
    const session = userEvent.setup();
    stubClipboard(async () => {
      throw new Error("secret clipboard detail");
    });
    const user = await openShareDialog(session);
    await user.click(screen.getByText("copy link"));
    expect(await screen.findByText("couldn't copy the link. try again.")).toBeTruthy();
    expect(screen.queryByText("secret clipboard detail")).toBeNull();
  });

  it("offers native share only when the browser does, and stays quiet on cancel", async () => {
    stubMatchMedia(false);
    const cancelled = new Error("dismissed quietly");
    cancelled.name = "AbortError";
    const share = vi.fn(async () => {
      throw cancelled;
    });
    stubNativeShare(share);
    renderShare();
    const user = await openShareDialog();
    await user.click(screen.getByText("share..."));
    expect(share).toHaveBeenCalledWith({
      title: "The Night Bus",
      url: `${window.location.origin}/t/thread-1`,
    });
    expect(screen.queryByText("couldn't share. try again.")).toBeNull();
    expect(screen.queryByText("dismissed quietly")).toBeNull();
  });

  it("generates a preview, downloads the image, and confirms", async () => {
    stubMatchMedia(false);
    const ctx = {
      fillStyle: "",
      strokeStyle: "",
      font: "",
      textAlign: "",
      textBaseline: "",
      lineWidth: 0,
      lineCap: "",
      globalAlpha: 1,
      save: vi.fn(),
      restore: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn(),
      measureText: (text: string) => ({ width: text.length * 10 }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      ctx as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => {
      callback(new Blob(["png"], { type: "image/png" }));
      return undefined;
    });
    const createObjectURL = vi.fn(() => "blob:card");
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const anchorClick = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    renderShare();
    const user = await openShareDialog();
    await user.click(screen.getByText("save as image"));

    const image = (await screen.findByAltText(
      "share image of this thread: The Night Bus",
    )) as HTMLImageElement;
    expect(image.src).toContain("blob:card");
    expect(anchorClick).toHaveBeenCalled();
    expect(await screen.findByText("image saved.")).toBeTruthy();
  });

  it("maps an image failure to copy, never the raw message", async () => {
    stubMatchMedia(false);
    const ctx = {
      fillStyle: "",
      strokeStyle: "",
      font: "",
      textAlign: "",
      textBaseline: "",
      lineWidth: 0,
      lineCap: "",
      globalAlpha: 1,
      save: vi.fn(),
      restore: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn(),
      measureText: (text: string) => ({ width: text.length * 10 }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      ctx as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => {
      callback(null);
      return undefined;
    });
    Object.assign(URL, {
      createObjectURL: vi.fn(() => "blob:card"),
      revokeObjectURL: vi.fn(),
    });

    renderShare();
    const user = await openShareDialog();
    await user.click(screen.getByText("save as image"));
    expect(await screen.findByText("couldn't make the image. try again.")).toBeTruthy();
    expect(screen.queryByText("could not encode image")).toBeNull();
  });
});
