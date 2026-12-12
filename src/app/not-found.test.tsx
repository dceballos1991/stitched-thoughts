import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import RootNotFound from "./not-found";
import RootError from "./error";
import ThreadNotFound from "./(app)/t/[id]/not-found";
import WriterNotFound from "./(app)/w/[penName]/not-found";
import TagNotFound from "./(app)/tag/[tag]/not-found";

afterEach(() => cleanup());

// SEO-A branded error surfaces (S9, Q3 headings): each not-found
// page carries exactly one h1 with quiet lowercase copy, and the
// root error boundary leaks no error, digest or stitch text.
describe("branded 404 pages", () => {
  it("root not-found has one h1 and a way home", () => {
    render(<RootNotFound />);
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("this isn't here.");
    expect(screen.getByRole("link", { name: "back to all threads" }).getAttribute("href")).toBe("/");
  });

  it("thread not-found has one h1", () => {
    render(<ThreadNotFound />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "this thread isn't here.",
    );
  });

  it("writer not-found has one h1", () => {
    render(<WriterNotFound />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "this pen name isn't here.",
    );
  });

  it("tag not-found has one h1", () => {
    render(<TagNotFound />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "this tag isn't here.",
    );
  });
});

describe("root error boundary", () => {
  it("shows quiet copy with one h1 and no leaked error detail", () => {
    render(<RootError error={new Error("secret digest detail")} reset={() => undefined} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "something went wrong.",
    );
    expect(screen.getByText("try again in a moment.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("secret digest detail");
    expect(document.body.textContent).not.toContain("digest");
  });
});
