import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSoundProvider, makeFakeSound } from "@/test/fake-sound";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Drawer,
  DrawerBackdrop,
  DrawerContent,
  DrawerTitle,
  Tabs,
  TabsIndicator,
  TabsList,
  TabsPanel,
  TabsTab,
} from "../index";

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
  if (typeof Element.prototype.animate !== "function") {
    Object.defineProperty(Element.prototype, "animate", {
      configurable: true,
      value: () => {
        const animation = {
          currentTime: 0,
          startTime: 0,
          onfinish: null as null | (() => void),
          oncancel: null as null | (() => void),
          finished: Promise.resolve(),
          pause() {},
          play() {},
          cancel() {},
          finish() {},
          commitStyles() {},
        };
        queueMicrotask(() => {
          animation.onfinish?.();
        });
        return animation;
      },
    });
  }
});

afterEach(() => {
  cleanup();
});

let fake: ReturnType<typeof makeFakeSound>;

beforeEach(() => {
  fake = makeFakeSound();
});

describe("Tabs sound", () => {
  it("plays nav.tab on a user tab switch and nothing on mount", async () => {
    const user = userEvent.setup();
    render(
      <FakeSoundProvider api={fake.api}>
        <Tabs defaultValue="open">
          <TabsList aria-label="Threads">
            <TabsTab value="open">Open</TabsTab>
            <TabsTab value="knotted">Knotted</TabsTab>
            <TabsIndicator />
          </TabsList>
          <TabsPanel value="open">open panel</TabsPanel>
          <TabsPanel value="knotted">knotted panel</TabsPanel>
        </Tabs>
      </FakeSoundProvider>,
    );
    expect(fake.names()).toEqual([]);

    await user.click(screen.getByRole("tab", { name: "Knotted" }));
    expect(fake.names()).toEqual(["nav.tab"]);

    await user.click(screen.getByRole("tab", { name: "Open" }));
    expect(fake.names()).toEqual(["nav.tab", "nav.tab"]);
  });
});

describe("Dialog sound", () => {
  it("plays sheet.open/close with the music duck on user open and close", async () => {
    const user = userEvent.setup();
    render(
      <FakeSoundProvider api={fake.api}>
        <Dialog>
          <DialogTrigger>Knot this thread</DialogTrigger>
          <DialogBackdrop />
          <DialogContent>
            <DialogTitle>Knot this thread</DialogTitle>
            <DialogDescription>Seven hands have written here.</DialogDescription>
            <DialogClose variant="quiet">Keep writing</DialogClose>
          </DialogContent>
        </Dialog>
      </FakeSoundProvider>,
    );
    expect(fake.names()).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Knot this thread" }));
    expect(await screen.findByRole("dialog", { hidden: true })).toBeTruthy();
    await waitFor(() => expect(fake.names()).toEqual(["sheet.open"]));
    expect(fake.ducks).toEqual([{ reason: "sheet", active: true }]);

    await user.click(screen.getByRole("button", { name: "Keep writing", hidden: true }));
    await waitFor(() => expect(fake.names()).toEqual(["sheet.open", "sheet.close"]));
    expect(fake.ducks).toEqual([
      { reason: "sheet", active: true },
      { reason: "sheet", active: false },
    ]);
  });

  it("stays silent when a dialog mounts already open", async () => {
    render(
      <FakeSoundProvider api={fake.api}>
        <Dialog defaultOpen>
          <DialogBackdrop />
          <DialogContent>
            <DialogTitle>already open</DialogTitle>
          </DialogContent>
        </Dialog>
      </FakeSoundProvider>,
    );
    expect(await screen.findByRole("dialog", { hidden: true })).toBeTruthy();
    expect(fake.names()).toEqual([]);
    expect(fake.ducks).toEqual([]);
  });

  it("sounds for a controlled dialog whose parent opens it (the app's own flows)", async () => {
    const { rerender } = render(
      <FakeSoundProvider api={fake.api}>
        <Dialog open={false} onOpenChange={() => {}}>
          <DialogBackdrop />
          <DialogContent>
            <DialogTitle>controlled</DialogTitle>
          </DialogContent>
        </Dialog>
      </FakeSoundProvider>,
    );
    expect(fake.names()).toEqual([]);
    rerender(
      <FakeSoundProvider api={fake.api}>
        <Dialog open onOpenChange={() => {}}>
          <DialogBackdrop />
          <DialogContent>
            <DialogTitle>controlled</DialogTitle>
          </DialogContent>
        </Dialog>
      </FakeSoundProvider>,
    );
    await waitFor(() => expect(fake.names()).toEqual(["sheet.open"]));
    rerender(
      <FakeSoundProvider api={fake.api}>
        <Dialog open={false} onOpenChange={() => {}}>
          <DialogBackdrop />
          <DialogContent>
            <DialogTitle>controlled</DialogTitle>
          </DialogContent>
        </Dialog>
      </FakeSoundProvider>,
    );
    await waitFor(() => expect(fake.names()).toEqual(["sheet.open", "sheet.close"]));
  });
});

describe("Drawer sound", () => {
  it("stays silent on mount already open and sounds on user close", async () => {
    const user = userEvent.setup();
    render(
      <FakeSoundProvider api={fake.api}>
        <Drawer defaultOpen>
          <DrawerBackdrop />
          <DrawerContent>
            <DrawerTitle>drawer open</DrawerTitle>
          </DrawerContent>
        </Drawer>
      </FakeSoundProvider>,
    );
    await waitFor(() => expect(screen.getByText("drawer open")).toBeTruthy());
    expect(fake.names()).toEqual([]);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(fake.names()).toEqual(["sheet.close"]));
  });
});
