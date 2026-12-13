import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Me, Thread } from "@/domain/types";
import { Toaster } from "@/ui";
import { ShareButton, ShareStitchButton } from "./index";

const thread: Thread = {
  id: "thread-1",
  form: "story",
  title: "The Night Bus",
  seed: null,
  tags: [],
  lang: "en",
  dailyLineId: null,
  dailyLineHead: null,
  createdAt: "2026-12-11T09:00:00.000Z",
  knottedAt: null,
  keptByMe: false,
  stitches: [
    {
      id: "stitch-1",
      threadId: "thread-1",
      parentStitchId: null,
      hand: "h1",
      signature: "named",
      penName: "late_ferry",
      isMine: false,
      text: "Eleven forty, and the last passenger climbs aboard.",
      createdAt: "2026-12-11T09:00:00.000Z",
    },
  ],
  strands: [{ endStitchId: "stitch-1", length: 1, knotted: false }],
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

function stubCardCanvas() {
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
  Object.assign(URL, { createObjectURL: vi.fn(() => "blob:card"), revokeObjectURL: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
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
  // jsdom has no Popover API, which the sheet components present with; show
  // and hide by display instead (focus then behaves as in a browser).
  if (!("showPopover" in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, "showPopover", {
      configurable: true,
      value: function (this: HTMLElement) {
        this.style.display = "block";
      },
    });
    Object.defineProperty(HTMLElement.prototype, "hidePopover", {
      configurable: true,
      value: function (this: HTMLElement) {
        this.style.display = "none";
      },
    });
    Object.defineProperty(HTMLElement.prototype, "togglePopover", {
      configurable: true,
      value: function (this: HTMLElement) {
        this.style.display = "block";
        return true;
      },
    });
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

  it("makes save as image the one filled primary, last in a docked footer", async () => {
    stubMatchMedia(false);
    renderShare();
    await openShareDialog();
    const save = screen.getByRole("button", { name: "save as image" });
    expect(save.className).toContain("bg-ink");
    const copyLink = screen.getByRole("button", { name: "copy link" });
    expect(copyLink.className).not.toContain("bg-ink");
    const copyText = screen.getByRole("button", { name: "copy as text" });
    expect(copyLink.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(copyText.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const footer = save.closest(".sticky");
    expect(footer).not.toBeNull();
    expect(footer?.className).toContain("border-t");
    expect(footer?.className).toContain("pb-safe-4");
  });

  it("keeps the sheet scrollable with close inside it, so close stays reachable on short screens", async () => {
    stubMatchMedia(false);
    renderShare();
    await openShareDialog();
    const content = document.querySelector('[data-slot="dialog-content"]') as HTMLElement;
    expect(content).not.toBeNull();
    expect(content.className).toContain("overflow-y-auto");
    expect(content.className).toContain("sheet-frame");
    const closes = screen.getAllByRole("button", { name: "close", hidden: true });
    expect(closes.length).toBeGreaterThan(0);
    expect(closes.every((close) => content.contains(close))).toBe(true);
    // flows#4: the phone close sits at the top, before the slip preview,
    // so it stays reachable without scrolling the sheet.
    const preview = document.querySelector('[data-share-preview="thread"]');
    // F4: the preview ends on whole stitches — no internal height cap
    // or scroll box clipping mid-sentence; the sheet scrolls instead.
    expect(preview?.className).not.toContain("max-h-48");
    expect(preview?.className).toContain("shrink-0");
    expect(preview?.className).not.toContain("overflow-y-auto");
    expect(closes[0]?.compareDocumentPosition(preview as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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
    const box = screen.getByRole("checkbox", { name: "include hand marks", hidden: true });
    expect(box.getAttribute("aria-checked")).toBe("false");
    await user.click(box);
    expect(box.getAttribute("aria-checked")).toBe("true");
    await user.click(box);
    expect(box.getAttribute("aria-checked")).toBe("false");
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
    // No canvas here: the card render fails soft (null context)
    // and the share goes out without the file, as jsdom's real
    // getContext would (minus its "not implemented" notice).
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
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

  it("previews the slip first, labelled as showing everyone's words", async () => {
    stubMatchMedia(false);
    renderShare();
    await openShareDialog();
    const preview = document.querySelector('[data-share-preview="thread"]');
    expect(preview?.textContent).toContain("Eleven forty, and the last passenger climbs aboard.");
    expect(preview?.textContent).toContain("late_ferry");
    expect(screen.getByText("shows everyone's words.")).toBeTruthy();
  });

  it("copies the whole thread as text", async () => {
    stubMatchMedia(false);
    renderShare();
    const session = userEvent.setup();
    const writeText = vi.fn(async () => {});
    const user = await openShareDialog(session);
    stubClipboard(writeText);
    await user.click(screen.getByText("copy as text"));
    expect(writeText).toHaveBeenCalledWith(
      `The Night Bus\n\nEleven forty, and the last passenger climbs aboard.\n— late_ferry\n\n${window.location.origin}/t/thread-1`,
    );
    expect(await screen.findByText("copied as text.")).toBeTruthy();
  });

  it("offers an outside invite on an open thread, with an editable line", async () => {
    stubMatchMedia(false);
    renderShare();
    const session = userEvent.setup();
    const writeText = vi.fn(async () => {});
    const user = await openShareDialog(session);
    stubClipboard(writeText);

    expect(screen.getByText("ask someone for the next stitch")).toBeTruthy();
    const line = screen.getByLabelText("invitation line") as HTMLInputElement;
    expect(line.value).toBe("write a few words with me.");
    const link = screen.getByLabelText("invite link") as HTMLInputElement;
    expect(link.value).toBe(`${window.location.origin}/t/thread-1?next`);
    expect(link.readOnly).toBe(true);

    await user.click(line);
    await user.keyboard("{Control>}a{/Control}come and finish this.");
    expect(line.value).toBe("come and finish this.");
    await user.click(screen.getByText("copy invite"));
    expect(writeText).toHaveBeenCalledWith(
      `come and finish this. ${window.location.origin}/t/thread-1?next`,
    );
    expect(await screen.findByText("invite copied.")).toBeTruthy();
  });

  it("does not offer the outside invite on a knotted thread", async () => {
    stubMatchMedia(false);
    render(
      <Toaster>
        <ShareButton thread={{ ...thread, knottedAt: "2026-12-11T10:00:00.000Z" }} />
      </Toaster>,
    );
    await openShareDialog();
    expect(screen.queryByText("ask someone for the next stitch")).toBeNull();
    expect(screen.queryByLabelText("invite link")).toBeNull();
  });

  it("keeps the read-only URLs in ink-soft mono with a neutral selection, never seal (flows#5)", async () => {
    stubMatchMedia(false);
    renderShare();
    await openShareDialog();
    for (const label of ["thread link", "invite link"]) {
      const input = screen.getByLabelText(label) as HTMLInputElement;
      expect(input.className).toContain("text-ink-soft");
      expect(input.className).toContain("font-mono");
      expect(input.className).toContain("selection:bg-ink-wash");
      expect(input.className).not.toContain("seal");
    }
  });

  it("keeps the share trigger at the footer row's shared height", () => {
    stubMatchMedia(false);
    renderShare();
    const trigger = screen.getByRole("button", { name: "share this thread" });
    expect(trigger.className).toContain("min-h-11");
    expect(trigger.className).toContain("min-w-11");
  });

  it("leaves a blocked hand's stitches out of the preview and the copied text (code#5)", async () => {
    stubMatchMedia(false);
    const me: Me = {
      id: "me-1",
      penName: "reader",
      keptDates: [],
      wordsUsedToday: 0,
      claimed: true,
      spoolByUnit: { word: 0, char: 0 },
      lastSignature: null,
      following: [],
      keeps: [],
      readLanguages: [],
      blockedHands: [{ threadId: "thread-1", hand: "h2" }],
    };
    const withBlocked: Thread = {
      ...thread,
      stitches: [
        thread.stitches[0] as Thread["stitches"][number],
        {
          id: "stitch-2",
          threadId: "thread-1",
          parentStitchId: "stitch-1",
          hand: "h2",
          signature: "named",
          penName: "blocked_hand",
          isMine: false,
          text: "Words the reader never agreed to carry.",
          createdAt: "2026-12-11T09:30:00.000Z",
        },
      ],
      strands: [{ endStitchId: "stitch-2", length: 2, knotted: false }],
    };
    const session = userEvent.setup();
    render(
      <Toaster>
        <ShareButton thread={withBlocked} me={me} />
      </Toaster>,
    );
    const user = await openShareDialog(session);
    const preview = document.querySelector('[data-share-preview="thread"]');
    expect(preview?.textContent).toContain("Eleven forty");
    expect(preview?.textContent).not.toContain("Words the reader never agreed to carry.");
    expect(preview?.textContent).not.toContain("blocked_hand");

    const writeText = vi.fn(async () => {});
    stubClipboard(writeText);
    await user.click(screen.getByText("copy as text"));
    expect(writeText).toHaveBeenCalledWith(
      `The Night Bus\n\nEleven forty, and the last passenger climbs aboard.\n— late_ferry\n\n${window.location.origin}/t/thread-1`,
    );
  });

  it("clears the saved-image preview when the sheet reopens (code#16)", async () => {
    stubMatchMedia(false);
    stubCardCanvas();
    renderShare();
    const user = await openShareDialog();
    await user.click(screen.getByText("save as image"));
    const image = await screen.findByAltText("share image of this thread: The Night Bus");
    // flows#4: the outside-invite block stays above the saved preview.
    const invite = screen.getByText("ask someone for the next stitch");
    expect(invite.compareDocumentPosition(image) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const closes = screen.getAllByRole("button", { name: "close", hidden: true });
    await user.click(closes[closes.length - 1] as HTMLElement);
    await openShareDialog(user);
    expect(screen.queryByAltText("share image of this thread: The Night Bus")).toBeNull();
  });

  it("greets a just-knotted slip when opened by the parent", async () => {
    stubMatchMedia(false);
    render(
      <Toaster>
        <ShareButton thread={thread} open justKnotted hideTrigger />
      </Toaster>,
    );
    expect(await screen.findByText("knotted. here is the slip, if you would like to pass it on.")).toBeTruthy();
    expect(screen.getByText("shows everyone's words.")).toBeTruthy();
  });
});

describe("ShareStitchButton", () => {
  const multi: Thread = {
    ...thread,
    stitches: [
      thread.stitches[0] as Thread["stitches"][number],
      {
        id: "stitch-2",
        threadId: "thread-1",
        parentStitchId: "stitch-1",
        hand: "h2",
        signature: "anonymous",
        penName: null,
        isMine: false,
        text: "The bus sighs at the corner.",
        createdAt: "2026-12-11T09:30:00.000Z",
      },
    ],
    strands: [{ endStitchId: "stitch-2", length: 2, knotted: false }],
  };

  it("opens a narrow slip with the stitch's place and byline as authored", async () => {
    stubMatchMedia(false);
    const user = userEvent.setup();
    render(
      <Toaster>
        <ShareStitchButton thread={multi} stitch={multi.stitches[1] as Thread["stitches"][number]} index={1} total={2} />
      </Toaster>,
    );
    await user.click(screen.getByRole("button", { name: "share this stitch, stitch 2 of 2" }));
    expect(await screen.findByText("stitch 2 of 2")).toBeTruthy();
    const preview = document.querySelector('[data-share-preview="stitch"]');
    expect(preview?.textContent).toContain("stitch 2 of 2");
    expect(preview?.textContent).toContain("The bus sighs at the corner.");
    expect(preview?.textContent).toContain("anonymous");
    expect(preview?.textContent).not.toContain("Eleven forty");
  });

  it("clears the saved-image preview when the slip reopens (code#16)", async () => {
    stubMatchMedia(false);
    stubCardCanvas();
    const user = userEvent.setup();
    render(
      <Toaster>
        <ShareStitchButton thread={multi} stitch={multi.stitches[1] as Thread["stitches"][number]} index={1} total={2} />
      </Toaster>,
    );
    await user.click(screen.getByRole("button", { name: "share this stitch, stitch 2 of 2" }));
    await screen.findByText("stitch 2 of 2");
    await user.click(screen.getByText("save as image"));
    expect(await screen.findByAltText("share image of stitch 2 of 2")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close", hidden: true }));
    await user.click(screen.getByRole("button", { name: "share this stitch, stitch 2 of 2" }));
    await screen.findByText("stitch 2 of 2");
    expect(screen.queryByAltText("share image of stitch 2 of 2")).toBeNull();
  });

  it("makes save as image the filled primary of the stitch slip too", async () => {
    stubMatchMedia(false);
    const user = userEvent.setup();
    render(
      <Toaster>
        <ShareStitchButton thread={multi} stitch={multi.stitches[1] as Thread["stitches"][number]} index={1} total={2} />
      </Toaster>,
    );
    await user.click(screen.getByRole("button", { name: "share this stitch, stitch 2 of 2" }));
    await screen.findByText("stitch 2 of 2");
    const save = screen.getByRole("button", { name: "save as image" });
    expect(save.className).toContain("bg-ink");
    expect(save.closest(".sticky")?.className).toContain("pb-safe-4");
    expect(screen.getByRole("button", { name: "copy as text" }).className).not.toContain("bg-ink");
  });

  it("copies only that stitch as text", async () => {
    stubMatchMedia(false);
    const user = userEvent.setup();
    const writeText = vi.fn(async () => {});
    render(
      <Toaster>
        <ShareStitchButton thread={multi} stitch={multi.stitches[1] as Thread["stitches"][number]} index={1} total={2} />
      </Toaster>,
    );
    stubClipboard(writeText);
    await user.click(screen.getByRole("button", { name: "share this stitch, stitch 2 of 2" }));
    await screen.findByText("stitch 2 of 2");
    await user.click(screen.getByText("copy as text"));
    expect(writeText).toHaveBeenCalledWith(
      `stitch 2 of 2\n\nThe bus sighs at the corner.\n— anonymous\n\n${window.location.origin}/t/thread-1`,
    );
    expect(await screen.findByText("copied as text.")).toBeTruthy();
  });
});
