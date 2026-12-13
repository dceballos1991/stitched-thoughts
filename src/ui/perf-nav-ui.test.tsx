import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  Button,
  Dialog,
  DialogBackdrop,
  DialogContent,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "./index";
import { buttonClassName } from "./button";

afterEach(() => cleanup());

describe("press feedback (perf-nav P6)", () => {
  it("buttons settle their press colour quick, with an active state in every variant", () => {
    for (const variant of ["primary", "secondary", "quiet"] as const) {
      const classes = buttonClassName(variant);
      expect(classes).toContain("duration-quick");
      expect(classes).not.toContain("duration-calm");
      expect(classes).toContain("active:");
    }
    /* Colour-audit: the primary press deepens in ink; seal never
       marks a control, press included. */
    expect(buttonClassName("primary")).toContain("active:bg-ink-soft");
    expect(buttonClassName("primary")).not.toContain("seal");
  });

  it("a rendered button carries the quick press transition", () => {
    render(<Button variant="secondary">press me</Button>);
    expect(screen.getByRole("button", { name: "press me" }).className).toContain("duration-quick");
  });
});

describe("overlay durations (perf-nav P6: open ≤150 ms, close ≤120 ms)", () => {
  it("dialog backdrop and content settle with duration-overlay, never calm", () => {
    render(
      <Dialog open>
        <DialogBackdrop />
        <DialogContent>sheet body</DialogContent>
      </Dialog>,
    );
    const content = screen.getByText("sheet body");
    expect(content.className).toContain("duration-overlay");
    expect(content.className).not.toContain("duration-calm");
    const overlayNodes = document.querySelectorAll(".duration-overlay");
    expect(overlayNodes.length).toBeGreaterThanOrEqual(2);
    expect(document.querySelector(".duration-calm")).toBeNull();
  });

  it("menu content settles overlay-quick and its items answer presses at once", () => {
    render(
      <Menu defaultOpen>
        <MenuTrigger>account</MenuTrigger>
        <MenuContent>
          <MenuItem>your page</MenuItem>
        </MenuContent>
      </Menu>,
    );
    const item = screen.getByText("your page");
    expect(item.className).toContain("duration-quick");
    expect(item.className).toContain("active:bg-ink-wash");
    const content = item.closest("[class*='duration-overlay']");
    expect(content).not.toBeNull();
    expect(content?.className).not.toContain("duration-calm");
  });

  it("popover content settles with duration-overlay", () => {
    render(
      <Popover defaultOpen>
        <PopoverTrigger>notes</PopoverTrigger>
        <PopoverContent>note body</PopoverContent>
      </Popover>,
    );
    const content = screen.getByText("note body");
    expect(content.className).toContain("duration-overlay");
    expect(content.className).not.toContain("duration-calm");
  });
});
