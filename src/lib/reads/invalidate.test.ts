import { beforeEach, describe, expect, it, vi } from "vitest";

const updateTag = vi.fn();

vi.mock("next/cache", () => ({
  updateTag: (tag: string) => updateTag(tag),
}));

import {
  invalidateHandMarks,
  invalidateThreads,
  invalidateWriter,
} from "./invalidate";

beforeEach(() => {
  updateTag.mockClear();
});

describe("cache invalidation tags (D-35, D-51)", () => {
  it("invalidateHandMarks updates one mark:<id> tag per id", () => {
    invalidateHandMarks(["mark-a", "mark-b"]);
    expect(updateTag.mock.calls).toEqual([["mark:mark-a"], ["mark:mark-b"]]);
  });

  it("invalidateHandMarks with no ids updates nothing", () => {
    invalidateHandMarks([]);
    expect(updateTag).not.toHaveBeenCalled();
  });

  it("thread and writer tags keep their existing shapes", () => {
    invalidateThreads(["thread-1"]);
    invalidateWriter("heron");
    expect(updateTag.mock.calls).toEqual([["thread:thread-1"], ["writer:heron"]]);
  });
});
