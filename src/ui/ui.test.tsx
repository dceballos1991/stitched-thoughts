import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Field,
  FieldLabel,
  IconButton,
  Input,
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
  Separator,
  Sheet,
  Tabs,
  TabsIndicator,
  TabsList,
  TabsPanel,
  TabsTab,
  Text,
  Toggle,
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
  if (typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => {};
  }
});

describe("Button", () => {
  it("renders variants with their themed classes and accessible names", () => {
    render(
      <>
        <Button variant="primary">Add a stitch</Button>
        <Button variant="secondary">Keep</Button>
        <Button variant="quiet">Report</Button>
      </>,
    );
    expect(screen.getByRole("button", { name: "Add a stitch" }).className).toContain("bg-ink");
    expect(screen.getByRole("button", { name: "Add a stitch" }).className).toContain("h-9");
    expect(screen.getByRole("button", { name: "Keep" }).className).toContain("border-rule-strong");
    expect(screen.getByRole("button", { name: "Report" }).className).toContain("underline-offset-4");
  });

  it("IconButton takes its name from aria-label", () => {
    render(<IconButton aria-label="Add a stitch">+</IconButton>);
    expect(screen.getByRole("button", { name: "Add a stitch" }).className).toContain("size-9");
  });
});

describe("Field and Input", () => {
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
