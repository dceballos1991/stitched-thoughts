import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FakeSoundProvider, makeFakeSound } from "@/test/fake-sound";
import { Plus } from "lucide-react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  Button,
  Checkbox,
  CheckboxIndicator,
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
  Field,
  FieldLabel,
  Glyph,
  IconButton,
  Input,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogTitle,
  ResponsiveDialogTrigger,
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
  Separator,
  Sheet,
  Tabs,
  TabsIndicator,
  TabsList,
  TabsPanel,
  TabsTab,
  Text,
  Textarea,
  Toggle,
  Toaster,
  useIsNarrow,
  useMediaQuery,
  useToast,
} from "./index";

afterEach(() => {
  cleanup();
});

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
  if (typeof Element.prototype.animate !== "function") {
    Element.prototype.animate = () =>
      ({
        finished: Promise.resolve(),
        cancel: () => {},
        finish: () => {},
        play: () => {},
        pause: () => {},
        onfinish: null,
        currentTime: 0,
        playState: "finished",
      }) as unknown as Animation;
  }
  // jsdom has no Popover API, which popup parts present with. Show and hide by display instead.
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

describe("Button", () => {
  it("renders variants with their themed classes and accessible names", () => {
    render(
      <>
        <Button variant="primary">Add a stitch</Button>
        <Button variant="secondary">
          <Glyph name="share" />
          share this thread.
        </Button>
        <Button variant="quiet">Report</Button>
        <Button variant="quiet" size="sm">
          copy link.
        </Button>
        <Button variant="quiet" disabled>
          knotted
        </Button>
        <Button variant="danger" size="sm">
          clear for certain.
        </Button>
        <Button variant="plain" size="sm">
          spool
        </Button>
      </>,
    );
    expect(screen.getByRole("button", { name: "Add a stitch" }).className).toContain("bg-ink");
    expect(screen.getByRole("button", { name: "Add a stitch" }).className).toContain("h-9");
    /* btn-redo role 2: the thread-end share is the plain secondary
       outline — no fill, no seal. The share glyph is the one glyph
       exception (colour-audit icon rule): established symbol, ink. */
    const share = screen.getByRole("button", { name: "share this thread." });
    expect(share.className.split(" ")).toContain("border-rule-strong");
    expect(share.className.split(" ")).toContain("bg-transparent");
    expect(share.className.split(" ")).not.toContain("underline");
    expect(share.querySelector('[data-glyph="share"]')).toBeTruthy();
    expect(share.className).not.toContain("text-seal");
    /* btn-redo role 3: ink text action, fine rule at rest — generous
       8px offset at md, tighter 4px at meta size; disabled drops the
       rule and goes faint. No glyph leads any text action. */
    const quiet = screen.getByRole("button", { name: "Report" });
    expect(quiet.className.split(" ")).toContain("text-ink");
    expect(quiet.className.split(" ")).not.toContain("text-ink-soft");
    expect(quiet.className.split(" ")).toContain("underline");
    expect(quiet.className.split(" ")).toContain("decoration-rule-strong");
    expect(quiet.className.split(" ")).toContain("underline-offset-8");
    expect(quiet.querySelector("[data-glyph]")).toBeNull();
    const copy = screen.getByRole("button", { name: "copy link." });
    expect(copy.className.split(" ")).toContain("underline-offset-4");
    const knotted = screen.getByRole("button", { name: "knotted" });
    expect(knotted.className.split(" ")).toContain("disabled:no-underline");
    expect(knotted.className.split(" ")).toContain("disabled:text-ink-faint");
    /* btn-redo role 6: danger ink with its own fine rule at rest. */
    const danger = screen.getByRole("button", { name: "clear for certain." });
    expect(danger.className.split(" ")).toContain("text-danger");
    expect(danger.className.split(" ")).toContain("underline");
    expect(danger.className.split(" ")).toContain("decoration-danger");
    /* plain chrome: ink-soft wash trigger, never underlined. */
    const plain = screen.getByRole("button", { name: "spool" });
    expect(plain.className.split(" ")).toContain("text-ink-soft");
    expect(plain.className.split(" ")).not.toContain("underline");
  });

  it("IconButton takes its name from aria-label", () => {
    render(<IconButton aria-label="Add a stitch">+</IconButton>);
    expect(screen.getByRole("button", { name: "Add a stitch" }).className).toContain("size-9");
  });
});

describe("Field and Input", () => {
  it("plays nib sounds for dialog typing, and none while read-only (sound#17)", () => {
    const fake = makeFakeSound();
    render(
      <FakeSoundProvider api={fake.api}>
        <Input aria-label="pen name" />
        <Input aria-label="thread link" readOnly value="https://example.test/t/1" />
      </FakeSoundProvider>,
    );
    const field = screen.getByLabelText("pen name");
    fireEvent.keyDown(field, { key: "a" });
    fireEvent.keyDown(field, { key: " " });
    fireEvent.keyDown(field, { key: "Backspace" });
    fireEvent.keyDown(field, { key: "Shift" });
    fireEvent.keyDown(screen.getByLabelText("thread link"), { key: "x" });
    expect(fake.names()).toEqual(["type.letter", "type.space", "type.erase"]);
  });

  it("selection is a neutral ink wash, never seal (flows#5)", () => {
    render(<Input aria-label="thread link" readOnly value="https://example.test/t/1" />);
    const field = screen.getByLabelText("thread link");
    expect(field.className).toContain("selection:bg-ink-wash");
    expect(field.className).toContain("selection:text-ink");
  });

  it("wires the label to the input", () => {
    render(
      <Field>
        <FieldLabel>Pen name</FieldLabel>
        <Input placeholder="moth light" />
      </Field>,
    );
    expect(screen.getByLabelText("Pen name")).toBeTruthy();
  });
});

describe("Tabs", () => {
  it("switches panels when a tab is pressed", async () => {
    const user = userEvent.setup();
    render(
      <Tabs defaultValue="open">
        <TabsList aria-label="Threads">
          <TabsTab value="open">Open</TabsTab>
          <TabsTab value="knotted">Knotted</TabsTab>
          <TabsIndicator />
        </TabsList>
        <TabsPanel value="open">Open threads rest here.</TabsPanel>
        <TabsPanel value="knotted">Knotted threads rest here.</TabsPanel>
      </Tabs>,
    );
    expect(screen.getByText("Open threads rest here.")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Knotted" }));
    expect(screen.getByRole("tab", { name: "Knotted" }).getAttribute("aria-selected")).toBe("true");
    expect(await screen.findByText("Knotted threads rest here.")).toBeTruthy();
  });
});

describe("SegmentedControl", () => {
  it("checks the pressed item", async () => {
    const user = userEvent.setup();
    render(
      <SegmentedControl aria-label="Sign as" defaultValue="anonymous">
        <SegmentedControlIndicator />
        <SegmentedControlItem value="named">Named</SegmentedControlItem>
        <SegmentedControlItem value="anonymous">Anonymous</SegmentedControlItem>
      </SegmentedControl>,
    );
    expect(screen.getByRole("radio", { name: "Anonymous" }).getAttribute("aria-checked")).toBe("true");
    await user.click(screen.getByRole("radio", { name: "Named" }));
    expect(screen.getByRole("radio", { name: "Named" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "Anonymous" }).getAttribute("aria-checked")).toBe("false");
  });
});

describe("Dialog", () => {
  it("opens from its trigger and closes from a close part", async () => {
    const user = userEvent.setup();
    render(
      <Dialog>
        <DialogTrigger>Knot this thread</DialogTrigger>
        <DialogBackdrop />
        <DialogContent>
          <DialogTitle>Knot this thread</DialogTitle>
          <DialogDescription>Seven hands have written here.</DialogDescription>
          <DialogClose variant="quiet">Keep writing</DialogClose>
        </DialogContent>
      </Dialog>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Knot this thread" }));
    expect(await screen.findByRole("dialog", { hidden: true })).toBeTruthy();
    expect(screen.getByText("Seven hands have written here.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Keep writing", hidden: true }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("Toggle", () => {
  it("presses and reports aria-pressed", async () => {
    const user = userEvent.setup();
    render(<Toggle>Keep</Toggle>);
    const toggle = screen.getByRole("button", { name: "Keep" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    await user.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("Checkbox (code#7)", () => {
  it("toggles through the label and reports aria-checked", async () => {
    const user = userEvent.setup();
    render(
      <label>
        <Checkbox aria-label="include hand marks">
          <CheckboxIndicator />
        </Checkbox>
        include hand marks
      </label>,
    );
    const box = screen.getByRole("checkbox", { name: "include hand marks" });
    expect(box.getAttribute("aria-checked")).toBe("false");
    await user.click(screen.getByText("include hand marks"));
    expect(box.getAttribute("aria-checked")).toBe("true");
    await user.click(box);
    expect(box.getAttribute("aria-checked")).toBe("false");
  });
});

describe("Text, Sheet, and Separator", () => {
  it("Text renders the requested tag with the variant type classes", () => {
    render(
      <Text as="h1" variant="display">
        The tide was turning
      </Text>,
    );
    const heading = screen.getByRole("heading", { name: "The tide was turning" });
    expect(heading.tagName).toBe("H1");
    expect(heading.className).toContain("font-serif");
    expect(heading.className).toContain("text-display");
  });

  it("Sheet floats only when asked", () => {
    render(
      <>
        <Sheet>At rest</Sheet>
        <Sheet float>Floating</Sheet>
      </>,
    );
    expect(screen.getByText("At rest").className).toContain("shadow-sheet");
    expect(screen.getByText("At rest").className).not.toContain("shadow-float");
    expect(screen.getByText("Floating").className).toContain("shadow-float");
    expect(screen.getByText("Floating").className).toContain("bg-paper-raised");
  });

  it("Separator exposes the separator role", () => {
    render(<Separator aria-label="Between sections" />);
    expect(screen.getByRole("separator")).toBeTruthy();
  });
});

describe("coarse-pointer touch targets (design#4)", () => {
  it("raises every control to 44px on coarse pointers, label size unchanged", async () => {
    render(
      <>
        <Button size="sm">small button</Button>
        <Button size="md">medium button</Button>
        <IconButton aria-label="icon button">+</IconButton>
        <Toggle>toggle button</Toggle>
        <Tabs defaultValue="open">
          <TabsList aria-label="Threads">
            <TabsTab value="open">Open</TabsTab>
          </TabsList>
          <TabsPanel value="open">panel</TabsPanel>
        </Tabs>
        <SegmentedControl aria-label="Sign as" defaultValue="anonymous">
          <SegmentedControlIndicator />
          <SegmentedControlItem value="anonymous">Anonymous</SegmentedControlItem>
        </SegmentedControl>
        <Menu open onOpenChange={() => {}}>
          <MenuTrigger>menu trigger</MenuTrigger>
          <MenuContent>
            <MenuItem value="keep">keep</MenuItem>
          </MenuContent>
        </Menu>
      </>,
    );
    expect(screen.getByRole("button", { name: "small button" }).className).toContain("pointer-coarse:h-11");
    expect(screen.getByRole("button", { name: "medium button" }).className).toContain("pointer-coarse:h-11");
    expect(screen.getByRole("button", { name: "icon button" }).className).toContain("pointer-coarse:size-11");
    expect(screen.getByRole("button", { name: "toggle button" }).className).toContain("pointer-coarse:h-11");
    expect(screen.getByRole("tab", { name: "Open" }).className).toContain("pointer-coarse:min-h-11");
    expect(screen.getByRole("radio", { name: "Anonymous" }).className).toContain("pointer-coarse:h-11");
    expect((await screen.findByText("keep")).className).toContain("pointer-coarse:min-h-11");
  });
});

describe("render-prop triggers (code#4)", () => {
  it("does not stack button classes on a rendered IconButton", () => {
    render(
      <Popover>
        <PopoverTrigger
          render={
            <IconButton aria-label="notifications" variant="quiet" className="relative size-11 sm:size-9">
              <span aria-hidden="true">bell</span>
            </IconButton>
          }
        />
        <PopoverContent>notes</PopoverContent>
      </Popover>,
    );
    const bell = screen.getByRole("button", { name: "notifications" });
    expect(bell.className).toContain("size-11");
    expect(bell.className.split(" ")).not.toContain("px-4");
    expect(bell.className.split(" ")).not.toContain("h-9");
    expect(bell.className).not.toContain("border-rule-strong");
  });

  it("does not stack button classes on a rendered plain element", async () => {
    const user = userEvent.setup();
    render(
      <Dialog>
        <DialogTrigger render={<button type="button" className="mine">open mine</button>} />
        <DialogBackdrop />
        <DialogContent>
          <DialogTitle>mine</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const trigger = screen.getByRole("button", { name: "open mine" });
    expect(trigger.className).toBe("mine");
    await user.click(trigger);
    expect(await screen.findByRole("dialog", { hidden: true })).toBeTruthy();
  });
});

describe("useToast (code#1)", () => {
  function ToastProbe() {
    useToast();
    return null;
  }

  it("throws in development when no Toaster is above it", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("NODE_ENV", "development");
    expect(() => render(<ToastProbe />)).toThrow(/no <Toaster> above it/);
    vi.unstubAllEnvs();
    errorSpy.mockRestore();
  });

  it("warns and falls back outside development instead of crashing the tree", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<ToastProbe />)).not.toThrow();
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("no <Toaster> above it"));
    errorSpy.mockRestore();
  });

  it("resolves inside a Toaster", () => {
    render(
      <Toaster>
        <ToastProbe />
      </Toaster>,
    );
  });
});

describe("focus framing (design#15)", () => {
  it("bordered inputs focus by border-ink with no outline ring", () => {
    render(<Input aria-label="Pen name" />);
    const input = screen.getByLabelText("Pen name");
    expect(input.className).toContain("focus:border-ink");
    expect(input.className).toContain("focus:outline-none");
    expect(input.className).not.toContain("outline-offset-3");
  });

  it("the borderless textarea shows no outline, only a firmer placeholder", () => {
    render(<Textarea aria-label="Opening stitch" placeholder="begin…" />);
    const textarea = screen.getByLabelText("Opening stitch");
    expect(textarea.className).toContain("focus:outline-none");
    expect(textarea.className).toContain("focus:placeholder:text-ink-soft");
    expect(textarea.className).not.toContain("outline-offset-3");
  });
});

describe("backdrops use the scrim token (design#7)", () => {
  it("Dialog and Drawer backdrops are bg-scrim", async () => {
    render(
      <>
        <Dialog defaultOpen>
          <DialogBackdrop />
          <DialogContent>
            <DialogTitle>dialog</DialogTitle>
          </DialogContent>
        </Dialog>
        <Drawer defaultOpen>
          <DrawerBackdrop />
          <DrawerContent>
            <DrawerTitle>drawer</DrawerTitle>
          </DrawerContent>
        </Drawer>
      </>,
    );
    await waitFor(() =>
      expect(document.querySelectorAll('[data-slot*="backdrop"]').length).toBeGreaterThanOrEqual(2),
    );
    const backdrops = document.querySelectorAll('[data-slot*="backdrop"]');
    backdrops.forEach((backdrop) => {
      expect(backdrop.className).toContain("bg-scrim");
      expect(backdrop.className).not.toContain("bg-ink/20");
    });
  });
});

describe("Popover variants (design#14)", () => {
  it("plain has no thread accent; note carries the 2px thread border", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Popover>
          <PopoverTrigger variant="quiet">plain notes</PopoverTrigger>
          <PopoverContent>
            <p>plain body</p>
          </PopoverContent>
        </Popover>
        <div data-thread="2">
          <Popover>
            <PopoverTrigger variant="quiet">stitch note</PopoverTrigger>
            <PopoverContent variant="note">
              <p>note body</p>
            </PopoverContent>
          </Popover>
        </div>
      </>,
    );
    await user.click(screen.getByRole("button", { name: "plain notes" }));
    const plain = (await screen.findByText("plain body")).closest('[data-slot="popover-content"]') as HTMLElement;
    expect(plain.className).not.toContain("border-l-thread");
    expect(plain.className).not.toContain("border-l-2");
    await user.click(screen.getByRole("button", { name: "stitch note" }));
    const note = (await screen.findByText("note body")).closest('[data-slot="popover-content"]') as HTMLElement;
    expect(note.className).toContain("border-l-2");
    expect(note.className).toContain("border-l-thread");
  });
});

describe("SegmentedControl casing (design#23)", () => {
  it('casing="none" keeps the caller casing; the default uppercases', () => {
    render(
      <SegmentedControl aria-label="Sign as" defaultValue="named">
        <SegmentedControlIndicator />
        <SegmentedControlItem value="named" casing="none">
          moth light
        </SegmentedControlItem>
        <SegmentedControlItem value="anonymous">Anonymous</SegmentedControlItem>
      </SegmentedControl>,
    );
    const named = screen.getByRole("radio", { name: "moth light" });
    expect(named.className).toContain("normal-case");
    expect(named.className.split(" ")).not.toContain("uppercase");
    const anonymous = screen.getByRole("radio", { name: "Anonymous" });
    expect(anonymous.className).toContain("uppercase");
  });
});

describe("IconButton glyphs (design#18)", () => {
  it("defaults to text-ink and strokes child icons at 1.5 unless chosen", () => {
    render(
      <>
        <IconButton aria-label="add">
          <Plus aria-hidden="true" />
        </IconButton>
        <IconButton aria-label="keep">
          <Plus aria-hidden="true" strokeWidth={2} />
        </IconButton>
      </>,
    );
    const add = screen.getByRole("button", { name: "add" });
    expect(add.className).toContain("text-ink");
    expect(add.className.split(" ")).not.toContain("text-ink-soft");
    expect(add.querySelector("svg")?.getAttribute("stroke-width")).toBe("1.5");
    const keep = screen.getByRole("button", { name: "keep" });
    expect(keep.querySelector("svg")?.getAttribute("stroke-width")).toBe("2");
  });
});

describe("Textarea autosize and Field count/error (design#22, design#13)", () => {
  it("autosize grows with field-sizing-content from 3 lines", () => {
    render(<Textarea aria-label="Opening stitch" autosize placeholder="begin…" />);
    const textarea = screen.getByLabelText("Opening stitch") as HTMLTextAreaElement;
    expect(textarea.className).toContain("field-sizing-content");
    expect(textarea.rows).toBe(3);
  });

  it("renders the count right-aligned and the error text in the footer row", () => {
    render(
      <Field count="7 / 6 words" error="Titles are up to 6 words.">
        <FieldLabel>Title</FieldLabel>
        <Input aria-label="Title" aria-invalid="true" />
      </Field>,
    );
    expect(screen.getByText("Titles are up to 6 words.")).toBeTruthy();
    const count = screen.getByText("7 / 6 words");
    expect(count.className).toContain("ml-auto");
  });
});

describe("media queries and ResponsiveDialog (code#15)", () => {
  const originalMatchMedia = window.matchMedia;

  function stubMedia(matches: (query: string) => boolean) {
    window.matchMedia = ((query: string) => ({
      matches: matches(query),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    })) as typeof window.matchMedia;
  }

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  function NarrowProbe() {
    return <span>{useIsNarrow() ? "narrow" : "wide"}</span>;
  }

  function WideQueryProbe() {
    return <span>{useMediaQuery("(min-width: 700px)") ? "matches" : "no match"}</span>;
  }

  it("useIsNarrow follows the one narrow query and is SSR-safe without matchMedia", () => {
    stubMedia((query) => query.includes("pointer") || query.includes("639px"));
    render(<NarrowProbe />);
    expect(screen.getByText("narrow")).toBeTruthy();
    cleanup();
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
    render(<NarrowProbe />);
    expect(screen.getByText("wide")).toBeTruthy();
  });

  it("useMediaQuery tracks an arbitrary query", () => {
    stubMedia((query) => query.includes("700px"));
    render(<WideQueryProbe />);
    expect(screen.getByText("matches")).toBeTruthy();
  });

  it("ResponsiveDialog renders a Dialog when wide", async () => {
    const user = userEvent.setup();
    stubMedia(() => false);
    render(
      <ResponsiveDialog>
        <ResponsiveDialogTrigger>open sheet</ResponsiveDialogTrigger>
        <ResponsiveDialogContent>
          <ResponsiveDialogTitle>Open a thread</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>wide body</ResponsiveDialogDescription>
        </ResponsiveDialogContent>
      </ResponsiveDialog>,
    );
    await user.click(screen.getByRole("button", { name: "open sheet" }));
    expect(await screen.findByText("wide body")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "resize sheet" })).toBeNull();
  });

  it("ResponsiveDialog renders the bottom Drawer when narrow", async () => {
    const user = userEvent.setup();
    stubMedia((query) => query.includes("pointer") || query.includes("639px"));
    render(
      <ResponsiveDialog>
        <ResponsiveDialogTrigger>open sheet</ResponsiveDialogTrigger>
        <ResponsiveDialogContent>
          <ResponsiveDialogTitle>Open a thread</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>narrow body</ResponsiveDialogDescription>
        </ResponsiveDialogContent>
      </ResponsiveDialog>,
    );
    await user.click(screen.getByRole("button", { name: "open sheet" }));
    expect(await screen.findByText("narrow body")).toBeTruthy();
    const handle = screen.getByRole("button", { name: "resize sheet" });
    expect(handle).toBeTruthy();
    expect(handle.tabIndex).toBe(-1);
  });

  it("narrow sheet focuses its field only after the open settles, not at mount (w6 kbd)", async () => {
    stubMedia((query) => query.includes("pointer") || query.includes("639px"));
    function ControlledSheet() {
      const [open, setOpen] = useState(false);
      return (
        <ResponsiveDialog open={open} onOpenChange={setOpen}>
          <ResponsiveDialogTrigger>open compose</ResponsiveDialogTrigger>
          <ResponsiveDialogContent initialFocus="#kbd-field">
            <ResponsiveDialogTitle>compose</ResponsiveDialogTitle>
            <textarea id="kbd-field" aria-label="writing" />
          </ResponsiveDialogContent>
        </ResponsiveDialog>
      );
    }
    render(<ControlledSheet />);
    /* fireEvent is sync: right after the open the field must not hold
       focus yet. At mount the sheet itself holds focus; the field
       (and with it the phone keyboard) waits for the open animation
       to settle, so the keyboard's viewport settle never stacks on
       the rise. */
    fireEvent.click(screen.getByRole("button", { name: "open compose" }));
    const field = screen.getByLabelText("writing");
    expect(document.activeElement).not.toBe(field);
    await waitFor(() => expect(document.activeElement).toBe(field), { timeout: 3000 });
  });
});

describe("Checkbox (code#7)", () => {
  it("toggles through its label and paints the check only while checked", async () => {
    const user = userEvent.setup();
    render(
      <label>
        <Checkbox aria-label="include hand marks">
          <CheckboxIndicator />
        </Checkbox>
        include hand marks
      </label>,
    );
    const box = screen.getByRole("checkbox", { name: "include hand marks" });
    expect(box.getAttribute("aria-checked")).toBe("false");
    expect(box.className).toContain("data-checked:bg-ink");
    await user.click(screen.getByText("include hand marks"));
    expect(box.getAttribute("aria-checked")).toBe("true");
    expect(box.querySelector("svg")).toBeTruthy();
    await user.click(box);
    expect(box.getAttribute("aria-checked")).toBe("false");
  });
});

describe("Select", () => {
  it("opens from its trigger and reports the chosen value", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    const languages = [
      { value: "en", label: "english" },
      { value: "es", label: "spanish" },
      { value: "fr", label: "french" },
    ];
    render(
      <Field>
        <FieldLabel>language</FieldLabel>
        <Select value="en" onValueChange={onValueChange} items={languages}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {languages.map((language) => (
              <SelectItem key={language.value} value={language.value}>
                {language.label}
                <SelectItemIndicator>
                  <Plus />
                </SelectItemIndicator>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>,
    );

    const trigger = screen.getByRole("combobox", { name: "language" });
    expect(trigger.textContent).toContain("english");

    await user.click(trigger);
    const option = await screen.findByRole("option", { name: "spanish" });
    await user.click(option);

    expect(onValueChange).toHaveBeenCalledWith("es", expect.objectContaining({ reason: expect.any(String) }));
  });
});

describe("ResponsiveDialogTrigger (ui1 bug 4a)", () => {
  function ControlledSheet() {
    const [open, setOpen] = useState(false);
    return (
      <ResponsiveDialog open={open} onOpenChange={setOpen}>
        <ResponsiveDialogTrigger variant="quiet">see other lines from today.</ResponsiveDialogTrigger>
        <ResponsiveDialogContent>
          <ResponsiveDialogTitle>other lines from today.</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>tap a line to open its thread.</ResponsiveDialogDescription>
        </ResponsiveDialogContent>
      </ResponsiveDialog>
    );
  }

  it("a controlled trigger opens on a plain click, once", async () => {
    const user = userEvent.setup();
    render(<ControlledSheet />);
    const trigger = screen.getByRole("button", { name: "see other lines from today." });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await user.click(trigger);
    expect(await screen.findByText("tap a line to open its thread.")).toBeTruthy();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
  });
});
