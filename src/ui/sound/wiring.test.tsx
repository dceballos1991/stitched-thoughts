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
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
  Tabs,
  TabsIndicator,
  TabsList,
  TabsPanel,
  TabsTab,
  Toggle,
  ToggleGroup,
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

describe("Menu sound (W2)", () => {
  it("plays menu.open on trigger press and menu.close on Escape, silent on mount", async () => {
    const user = userEvent.setup();
    render(
      <FakeSoundProvider api={fake.api}>
        <Menu>
          <MenuTrigger render={<button type="button">account</button>} />
          <MenuContent>
            <MenuItem value="page">your page</MenuItem>
          </MenuContent>
        </Menu>
      </FakeSoundProvider>,
    );
    expect(fake.names()).toEqual([]);

    await user.click(screen.getByRole("button", { name: "account" }));
    await waitFor(() => expect(fake.names()).toEqual(["menu.open"]));

    await user.keyboard("{Escape}");
    await waitFor(() => expect(fake.names()).toEqual(["menu.open", "menu.close"]));
  });

  it("sounds menu.close when a plain item is chosen, and stays silent mounting open", async () => {
    const user = userEvent.setup();
    render(
      <FakeSoundProvider api={fake.api}>
        <Menu defaultOpen>
          <MenuTrigger render={<button type="button">account</button>} />
          <MenuContent>
            <MenuItem value="page">your page</MenuItem>
          </MenuContent>
        </Menu>
      </FakeSoundProvider>,
    );
    expect(await screen.findByText("your page")).toBeTruthy();
    expect(fake.names()).toEqual([]);

    const item = [...document.querySelectorAll('[role="menuitem"]')].find(
      (el) => el.textContent?.trim() === "your page",
    ) as HTMLElement;
    await user.click(item);
    await waitFor(() => expect(fake.names()).toEqual(["menu.close"]));
  });

  it("sounds for a controlled menu whose parent opens it, once per transition", async () => {
    const { rerender } = render(
      <FakeSoundProvider api={fake.api}>
        <Menu open={false} onOpenChange={() => {}}>
          <MenuTrigger render={<button type="button">account</button>} />
          <MenuContent>
            <MenuItem value="page">your page</MenuItem>
          </MenuContent>
        </Menu>
      </FakeSoundProvider>,
    );
    expect(fake.names()).toEqual([]);
    rerender(
      <FakeSoundProvider api={fake.api}>
        <Menu open onOpenChange={() => {}}>
          <MenuTrigger render={<button type="button">account</button>} />
          <MenuContent>
            <MenuItem value="page">your page</MenuItem>
          </MenuContent>
        </Menu>
      </FakeSoundProvider>,
    );
    await waitFor(() => expect(fake.names()).toEqual(["menu.open"]));
    rerender(
      <FakeSoundProvider api={fake.api}>
        <Menu open={false} onOpenChange={() => {}}>
          <MenuTrigger render={<button type="button">account</button>} />
          <MenuContent>
            <MenuItem value="page">your page</MenuItem>
          </MenuContent>
        </Menu>
      </FakeSoundProvider>,
    );
    await waitFor(() => expect(fake.names()).toEqual(["menu.open", "menu.close"]));
  });
});

describe("Popover sound (W2)", () => {
  it("plays popover.open/close on trigger press and Escape, silent on mount", async () => {
    const user = userEvent.setup();
    render(
      <FakeSoundProvider api={fake.api}>
        <Popover>
          <PopoverTrigger render={<button type="button">bell</button>} />
          <PopoverContent>
            <PopoverTitle>notifications</PopoverTitle>
          </PopoverContent>
        </Popover>
      </FakeSoundProvider>,
    );
    expect(fake.names()).toEqual([]);

    await user.click(screen.getByRole("button", { name: "bell" }));
    await waitFor(() => expect(fake.names()).toEqual(["popover.open"]));

    await user.keyboard("{Escape}");
    await waitFor(() => expect(fake.names()).toEqual(["popover.open", "popover.close"]));
  });

  it("stays silent when a popover mounts already open", async () => {
    render(
      <FakeSoundProvider api={fake.api}>
        <Popover defaultOpen>
          <PopoverTrigger render={<button type="button">bell</button>} />
          <PopoverContent>
            <PopoverTitle>notifications</PopoverTitle>
          </PopoverContent>
        </Popover>
      </FakeSoundProvider>,
    );
    expect(await screen.findByText("notifications")).toBeTruthy();
    expect(fake.names()).toEqual([]);
  });
});

describe("Toggle sound (W2)", () => {
  it("plays toggle.on/off on user presses and nothing on mount", async () => {
    const user = userEvent.setup();
    render(
      <FakeSoundProvider api={fake.api}>
        <Toggle>keep</Toggle>
      </FakeSoundProvider>,
    );
    expect(fake.names()).toEqual([]);

    await user.click(screen.getByRole("button", { name: "keep" }));
    expect(fake.names()).toEqual(["toggle.on"]);

    await user.click(screen.getByRole("button", { name: "keep" }));
    expect(fake.names()).toEqual(["toggle.on", "toggle.off"]);
  });

  it("stays silent for programmatic pressed changes and with sound={false}", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <FakeSoundProvider api={fake.api}>
        <Toggle pressed={false} onPressedChange={() => {}}>
          keep
        </Toggle>
      </FakeSoundProvider>,
    );
    rerender(
      <FakeSoundProvider api={fake.api}>
        <Toggle pressed onPressedChange={() => {}}>
          keep
        </Toggle>
      </FakeSoundProvider>,
    );
    expect(fake.names()).toEqual([]);

    cleanup();
    render(
      <FakeSoundProvider api={fake.api}>
        <Toggle sound={false}>keep</Toggle>
      </FakeSoundProvider>,
    );
    await user.click(screen.getByRole("button", { name: "keep" }));
    expect(fake.names()).toEqual([]);
  });

  it("plays consumer onPressedChange alongside the wrapper sound", async () => {
    const user = userEvent.setup();
    const seen: boolean[] = [];
    render(
      <FakeSoundProvider api={fake.api}>
        <Toggle onPressedChange={(next) => seen.push(next)}>keep</Toggle>
      </FakeSoundProvider>,
    );
    await user.click(screen.getByRole("button", { name: "keep" }));
    expect(seen).toEqual([true]);
    expect(fake.names()).toEqual(["toggle.on"]);
  });
});

describe("ToggleGroup sound (W2)", () => {
  it("plays once per press from the group, not per item", async () => {
    const user = userEvent.setup();
    render(
      <FakeSoundProvider api={fake.api}>
        <ToggleGroup aria-label="Keep state" defaultValue={[]}>
          <Toggle value="keep">keep</Toggle>
          <Toggle value="seed">seed</Toggle>
        </ToggleGroup>
      </FakeSoundProvider>,
    );
    expect(fake.names()).toEqual([]);

    await user.click(screen.getByRole("button", { name: "keep" }));
    expect(fake.names()).toEqual(["toggle.on"]);

    await user.click(screen.getByRole("button", { name: "keep" }));
    expect(fake.names()).toEqual(["toggle.on", "toggle.off"]);
  });
});
