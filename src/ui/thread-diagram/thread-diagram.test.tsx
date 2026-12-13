import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeSoundProvider, makeFakeSound } from "@/test/fake-sound";
import type { Thread } from "@/domain/types";
import { ThreadDiagram } from "./thread-diagram";
import {
  FULL_METRICS,
  layoutDiagram,
  segmentDrawOrder,
  segmentPath,
  sharedPrefixOf,
} from "./layout";
import { diagramStrandsFromThread, strandCountLabel, strandLead, type DiagramStrand } from "./model";

afterEach(() => cleanup());

const hands = new Map([
  ["milo", 1],
  ["sabel", 2],
  ["ina", 3],
  ["wren", 4],
  ["joost", 5],
  ["marrow", 6],
  ["ana", 1],
  ["otto", 3],
  ["henry", 4],
  ["behar", 5],
]);

function stitch(id: string, hand: string, parentStitchId: string | null, text: string) {
  return { id, hand, parentStitchId, text };
}

/** Two strands of four, splitting after the third stitch. */
function twoStrands(): DiagramStrand[] {
  const s1 = stitch("s1", "milo", null, "The letter box on Mill Lane has stood since before the mill closed.");
  const s2 = stitch("s2", "sabel", "s1", "This morning there was a letter inside it anyway, no stamp, no name.");
  const s3 = stitch("s3", "ina", "s2", "It said the lane could keep what it was given. Not the fields.");
  const s4 = stitch("s4", "wren", "s3", "So we began leaving ours, one a week, folded small, for neighbours.");
  const s5 = stitch("s5", "joost", "s3", "No. Mine stays unsent. Some letters do their work in the drawer.");
  return [
    { endStitchId: "s4", knotted: false, stitches: [s1, s2, s3, s4] },
    { endStitchId: "s5", knotted: false, stitches: [s1, s2, s3, s5] },
  ];
}

/** The maximal thread: 3 strands, splits at depths 3 and 5, lengths 8/6/6, the long strand knotted. */
function threeStrands(): DiagramStrand[] {
  const a = stitch("a", "milo", null, "When my grandmother died, the loom stayed standing in the shed.");
  const b = stitch("b", "sabel", "a", "We were going to strip it for firewood by Friday. She would have approved.");
  const c = stitch("c", "ina", "b", "So we left it strung and sat with tea in that thread-smelling dark.");
  const d = stitch("d", "wren", "c", "I chose the waiting. I came back each evening and wove one row.");
  const e = stitch("e", "joost", "d", "I unmade it instead. Row by row, the cloth gone back to thread.");
  const f = stitch("f", "marrow", "e", "By the third evening the shed floor was soft with cut ends.");
  const g = stitch("g", "ana", "f", "Autumn came with the warp still up, shining in the door light.");
  const h = stitch("h", "sabel", "g", "In spring i wove the last row and tied it off with her knot, the one that looks unfinished on purpose.");
  const i = stitch("i", "otto", "c", "I took the third way, which is only the second way slower.");
  const j = stitch("j", "henry", "i", "The entries are plain. Morning, shed, threads white. Evening, shed, threads grey.");
  const l = stitch("l", "otto", "j", "Winter closed the shed door on its own, gently, twice. The notebook says the threads held.");
  const m = stitch("m", "ana", "j", "By thaw the splices had taken the strain and the warp sang when the wind came through.");
  return [
    { endStitchId: "h", knotted: true, stitches: [a, b, c, d, e, f, g, h] },
    { endStitchId: "l", knotted: false, stitches: [a, b, c, i, j, l] },
    { endStitchId: "m", knotted: false, stitches: [a, b, c, i, j, m] },
  ];
}

describe("strandLead and strandCountLabel", () => {
  it("takes five words and marks the cut", () => {
    expect(strandLead("In spring i wove the last row")).toEqual({ text: "In spring i wove the", hasMore: true });
    expect(strandLead("short end.")).toEqual({ text: "short end.", hasMore: false });
    expect(strandLead("")).toEqual({ text: "", hasMore: false });
  });

  it("falls back to characters when the words carry no spaces", () => {
    const lead = strandLead("これはながいぶんしょうですこれはながいぶんしょうです");
    expect(lead.hasMore).toBe(true);
    expect([...lead.text]).toHaveLength(16);
  });

  it("labels counts with terminal periods", () => {
    expect(strandCountLabel(1)).toBe("1 stitch.");
    expect(strandCountLabel(8)).toBe("8 stitches.");
  });
});

describe("layoutDiagram", () => {
  it("puts the shared trunk on the centre line and the endings on the fringe in strand order", () => {
    const layout = layoutDiagram(threeStrands(), "seed", FULL_METRICS);
    expect(layout.shared).toBe(3);
    expect(layout.points.get("a")?.x).toBeCloseTo(180, 0);
    expect(layout.points.get("h")?.y).toBe(FULL_METRICS.bottomY);
    expect(layout.points.get("l")?.y).toBe(FULL_METRICS.bottomY);
    expect(layout.points.get("m")?.y).toBe(FULL_METRICS.bottomY);
    const hx = layout.points.get("h")?.x ?? 0;
    const lx = layout.points.get("l")?.x ?? 0;
    const mx = layout.points.get("m")?.x ?? 0;
    expect(hx).toBeLessThan(lx);
    expect(lx).toBeLessThan(mx);
    // the nested split: j is shared by the two right strands, so it sits right of centre
    expect(layout.points.get("j")?.x).toBeGreaterThan(180);
  });

  it("is stable for a seed and differs between seeds", () => {
    const one = layoutDiagram(threeStrands(), "thread-one", FULL_METRICS);
    const again = layoutDiagram(threeStrands(), "thread-one", FULL_METRICS);
    const other = layoutDiagram(threeStrands(), "thread-two", FULL_METRICS);
    expect(one.points.get("d")).toEqual(again.points.get("d"));
    const differs = [...one.points.values()].some((point, index) => {
      const otherPoint = [...other.points.values()][index];
      return otherPoint === undefined || Math.abs(point.x - otherPoint.x) > 0.01 || Math.abs(point.y - otherPoint.y) > 0.01;
    });
    expect(differs).toBe(true);
  });

  it("draws each segment as one mostly-vertical curve", () => {
    const d = segmentPath({ x: 180, y: 44 }, { x: 210, y: 120 }, 3);
    expect(d.startsWith("M 180.0 44.0 C ")).toBe(true);
    expect(d.endsWith(", 210.0 120.0")).toBe(true);
  });

  it("orders the draw-on trunk first, then each strand in order", () => {
    const strands = threeStrands();
    const layout = layoutDiagram(strands, "seed", FULL_METRICS);
    const order = segmentDrawOrder(layout, strands);
    // Trunk segments (arriving at b, c) draw first, from the knot.
    expect(order.get("b")).toBe(0);
    expect(order.get("c")).toBe(1);
    // Then strand one forks off stitch by stitch.
    expect(order.get("d")).toBe(2);
    expect(order.get("h")).toBe(6);
    // The nested subtree grows with its first strand, its last
    // sibling segment closing the sequence.
    expect(order.get("i")).toBe(7);
    expect(order.get("l")).toBe(9);
    expect(order.get("m")).toBe(10);
    // The opening stitch has no segment.
    expect(order.has("a")).toBe(false);
    expect(order.size).toBe(11);
  });

  it("counts the shared prefix across paths", () => {
    const paths = threeStrands().map((strand) => strand.stitches);
    expect(sharedPrefixOf(paths)).toBe(3);
    expect(sharedPrefixOf([paths[0] ?? []])).toBe(8);
    expect(sharedPrefixOf([])).toBe(0);
  });
});

describe("diagramStrandsFromThread", () => {
  it("projects a thread's strands with paths and knot states", () => {
    const strands = threeStrands();
    const byId = new Map<string, DiagramStrand["stitches"][number]>();
    const order: string[] = [];
    for (const strand of strands) {
      for (const entry of strand.stitches) {
        if (!byId.has(entry.id)) {
          byId.set(entry.id, entry);
          order.push(entry.id);
        }
      }
    }
    const thread = {
      id: "t",
      knottedAt: null,
      strands: strands.map((strand) => ({
        endStitchId: strand.endStitchId,
        length: strand.stitches.length,
        knotted: strand.knotted,
      })),
      stitches: order.map((id) => {
        const entry = byId.get(id);
        return {
          id,
          threadId: "t",
          parentStitchId: entry?.parentStitchId ?? null,
          hand: entry?.hand ?? "milo",
          signature: "anonymous",
          penName: null,
          isMine: false,
          text: entry?.text ?? "",
          createdAt: "2026-12-12T00:00:00Z",
        };
      }),
    } as unknown as Thread;
    const projected = diagramStrandsFromThread(thread);
    expect(projected.map((strand) => strand.endStitchId)).toEqual(["h", "l", "m"]);
    expect(projected.map((strand) => strand.stitches.length)).toEqual([8, 6, 6]);
    expect(projected.map((strand) => strand.knotted)).toEqual([true, false, false]);
  });
});

describe("ThreadDiagram full", () => {
  it("renders nothing for an unsplit or empty thread", () => {
    const { container } = render(
      <ThreadDiagram strands={[threeStrands()[0] ?? []]} hands={hands} activeEndId={null} onPick={() => undefined} />,
    );
    expect(container.querySelector("[data-thread-diagram]")).toBeNull();
    const empty = render(<ThreadDiagram strands={[]} hands={hands} activeEndId={null} onPick={() => undefined} />);
    expect(empty.container.querySelector("[data-thread-diagram]")).toBeNull();
  });

  it("draws one coloured segment per stitch after the opening, one dot per stitch", () => {
    const { container } = render(
      <ThreadDiagram strands={threeStrands()} hands={hands} activeEndId={null} onPick={() => undefined} />,
    );
    // twelve unique stitches (a..j, l, m): one dot each, one segment per stitch after the opening
    const segments = container.querySelectorAll("[data-diagram-segment]");
    const dots = container.querySelectorAll("[data-stitch-dot]");
    expect(dots).toHaveLength(12);
    expect(segments).toHaveLength(11);
    // segments take the hand colour of the stitch they arrive at
    const toH = container.querySelector('[data-diagram-segment="h"]');
    expect(toH?.getAttribute("data-thread")).toBe("2");
    const toM = container.querySelector('[data-diagram-segment="m"]');
    expect(toM?.getAttribute("data-thread")).toBe("1");
    expect(container.querySelector("[data-opening-knot]")).not.toBeNull();
  });

  it("names the split beside its node, says pick an ending over the cards, and shows one ending button per strand", () => {
    const { container } = render(
      <ThreadDiagram strands={threeStrands()} hands={hands} activeEndId={null} onPick={() => undefined} />,
    );
    expect(screen.getByText("this thread splits here.")).toBeTruthy();
    expect(container.querySelector("[data-split-label]")).not.toBeNull();
    expect(screen.getByText("pick an ending.")).toBeTruthy();
    // One ending card and one branch hit per strand.
    expect(container.querySelectorAll("[data-ending]")).toHaveLength(3);
    expect(container.querySelectorAll("[data-branch-hit]")).toHaveLength(3);
    expect(screen.getAllByRole("button")).toHaveLength(6);
    expect(screen.getByText("In spring i wove the...")).toBeTruthy();
    expect(screen.getByText("8 stitches.")).toBeTruthy();
    expect(screen.getByText("knotted.")).toBeTruthy();
    expect(screen.getByLabelText(/read the strand ending Winter closed the shed door/)).toBeTruthy();
  });

  it("calls onPick with the end id and sounds the end hand's knot", async () => {
    const fake = makeFakeSound();
    const onPick = vi.fn();
    render(
      <FakeSoundProvider api={fake.api}>
        <ThreadDiagram strands={threeStrands()} hands={hands} activeEndId={null} onPick={onPick} />
      </FakeSoundProvider>,
    );
    // The growth begins a beat after the map is seen, with one pad.
    await waitFor(() => expect(fake.count("strand.draw")).toBeGreaterThanOrEqual(1));
    fireEvent.click(screen.getByLabelText(/read the strand ending In spring/));
    expect(onPick).toHaveBeenCalledWith("h");
    // The map drew itself on open, and the pick sounds the end hand.
    await waitFor(() => {
      expect(fake.plays).toContainEqual({ name: "knot.hover", opts: { thread: 2 } });
    });
    const drawPlays = fake.plays.filter((play) => play.name === "strand.draw");
    expect(drawPlays.length).toBeGreaterThanOrEqual(1);
    const padMs = drawPlays[0]?.opts?.durationMs ?? 0;
    expect(padMs).toBeGreaterThanOrEqual(1800);
    expect(padMs).toBeLessThanOrEqual(2400);
  });

  it("ties the knotted strand's tassel and leaves the open ones loose", () => {
    const { container } = render(
      <ThreadDiagram strands={threeStrands()} hands={hands} activeEndId={null} onPick={() => undefined} />,
    );
    const tassels = container.querySelectorAll("[data-tassel]");
    expect(tassels).toHaveLength(3);
    const knotted = container.querySelector('[data-tassel="h"]');
    expect(knotted?.getAttribute("data-knotted")).toBe("true");
    expect(knotted?.querySelector("[data-knotted-bead]")).not.toBeNull();
    const open = container.querySelector('[data-tassel="l"]');
    expect(open?.getAttribute("data-knotted")).toBe("false");
    expect(open?.querySelector("[data-knotted-bead]")).toBeNull();
  });

  it("lights the picked path from its end upward and slackens the rest", () => {
    const { container } = render(
      <ThreadDiagram strands={threeStrands()} hands={hands} activeEndId="l" onPick={() => undefined} />,
    );
    const lit = container.querySelectorAll("[data-lit-segment]");
    // path a-b-c-i-j-l: five segments arrive at b, c, i, j, l
    expect([...lit].map((node) => node.getAttribute("data-lit-segment"))).toEqual(["b", "c", "i", "j", "l"]);
    // the segment nearest the tassel draws first: no delay on l, a delay on the trunk
    expect(container.querySelector('[data-lit-segment="l"]')?.getAttribute("class")).not.toContain("delay-");
    expect(container.querySelector('[data-lit-segment="b"]')?.getAttribute("class")).toContain("delay-");
    // off-path segments slacken but stay readable, on-path segments stay full
    expect(container.querySelector('[data-diagram-segment="h"]')?.getAttribute("class")).toContain("opacity-55");
    expect(container.querySelector('[data-diagram-segment="l"]')?.getAttribute("class")).toContain("opacity-100");
    const pressed = screen.getByLabelText(/read the strand ending Winter closed/);
    expect(pressed.getAttribute("aria-pressed")).toBe("true");
  });

  it("treats an unknown active end as no pick", () => {
    const { container } = render(
      <ThreadDiagram strands={twoStrands()} hands={hands} activeEndId="missing" onPick={() => undefined} />,
    );
    expect(container.querySelector("[data-lit-path]")).toBeNull();
    expect(container.querySelector('[data-diagram-segment="s4"]')?.getAttribute("class")).toContain("opacity-70");
  });

  it("is stable across renders: the same thread lays out identically", () => {
    const first = render(
      <ThreadDiagram strands={threeStrands()} hands={hands} activeEndId={null} onPick={() => undefined} />,
    );
    const firstD = first.container.querySelector('[data-diagram-segment="e"]')?.getAttribute("d");
    first.unmount();
    const second = render(
      <ThreadDiagram strands={threeStrands()} hands={hands} activeEndId={null} onPick={() => undefined} />,
    );
    expect(second.container.querySelector('[data-diagram-segment="e"]')?.getAttribute("d")).toBe(firstD);
  });
});

describe("ThreadDiagram branch hits", () => {
  it("gives each strand a generous keyboard-reachable button over its own curve, dots and tassel", () => {
    const { container } = render(
      <ThreadDiagram strands={twoStrands()} hands={hands} activeEndId={null} onPick={() => undefined} animateDrawOn={false} />,
    );
    const hit = container.querySelector('[data-branch-hit="s5"]');
    expect(hit?.getAttribute("role")).toBe("button");
    expect(hit?.getAttribute("tabindex")).toBe("0");
    expect(hit?.getAttribute("aria-pressed")).toBe("false");
    expect(hit?.getAttribute("aria-label")).toContain("switch to the strand ending No. Mine stays unsent");
    // Its own segment arriving at s5, drawn thick for a generous target.
    const paths = hit?.querySelectorAll('[data-branch-hit-path="s5"]');
    expect(paths).toHaveLength(1);
    expect(paths?.[0]?.getAttribute("stroke-width")).toBe("26");
    expect(hit?.querySelectorAll('[data-branch-hit-dot="s5"]')).toHaveLength(1);
    expect(hit?.querySelector('[data-branch-hit-tassel="s5"]')).not.toBeNull();
    // Warming the branch (hover/focus) brightens its own thin line;
    // the wide hit stroke itself never shows (no halo).
    const glow = paths?.[0]?.nextElementSibling;
    expect(glow?.getAttribute("stroke-width")).toBe("2.5");
    fireEvent.mouseEnter(hit as Element);
    expect(paths?.[0]?.getAttribute("class")).toContain("opacity-0");
    expect(glow?.getAttribute("class")).toContain("opacity-100");
    fireEvent.mouseLeave(hit as Element);
    expect(glow?.getAttribute("class")).toContain("opacity-0");
  });

  it("covers only the stitches unique to each strand, never the shared trunk or a shared subtree", () => {
    const { container } = render(
      <ThreadDiagram strands={threeStrands()} hands={hands} activeEndId={null} onPick={() => undefined} animateDrawOn={false} />,
    );
    const pathsFor = (endId: string) =>
      container.querySelectorAll(`[data-branch-hit-path="${endId}"]`).length;
    // Strand one's own: d,e,f,g,h. The nested pair share i and j, so
    // only their final segments (l, m) name a single strand.
    expect(pathsFor("h")).toBe(5);
    expect(pathsFor("l")).toBe(1);
    expect(pathsFor("m")).toBe(1);
  });

  it("clicking an unselected branch picks its strand and sounds the end hand's knot", () => {
    const fake = makeFakeSound();
    const onPick = vi.fn();
    const { container } = render(
      <FakeSoundProvider api={fake.api}>
        <ThreadDiagram strands={twoStrands()} hands={hands} activeEndId={null} onPick={onPick} animateDrawOn={false} />
      </FakeSoundProvider>,
    );
    fireEvent.click(container.querySelector('[data-branch-hit="s5"]') as Element);
    expect(onPick).toHaveBeenCalledWith("s5");
    expect(fake.plays).toEqual([{ name: "knot.hover", opts: { thread: 5 } }]);
  });

  it("Enter and Space on a branch pick it; other keys do not", () => {
    const onPick = vi.fn();
    const { container } = render(
      <ThreadDiagram strands={twoStrands()} hands={hands} activeEndId={null} onPick={onPick} animateDrawOn={false} />,
    );
    const hit = container.querySelector('[data-branch-hit="s4"]') as Element;
    fireEvent.keyDown(hit, { key: "a" });
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.keyDown(hit, { key: "Enter" });
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenLastCalledWith("s4");
    fireEvent.keyDown(hit, { key: " " });
    expect(onPick).toHaveBeenCalledTimes(2);
  });

  it("the lit branch is pressed and clicking it does not pick again; the trunk names no strand", () => {
    const onPick = vi.fn();
    const { container } = render(
      <ThreadDiagram strands={twoStrands()} hands={hands} activeEndId="s4" onPick={onPick} animateDrawOn={false} />,
    );
    const lit = container.querySelector('[data-branch-hit="s4"]');
    expect(lit?.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(lit as Element);
    expect(onPick).not.toHaveBeenCalled();
    // A trunk segment belongs to every strand: no hit shape covers it.
    fireEvent.click(container.querySelector('[data-diagram-segment="s2"]') as Element);
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(container.querySelector('[data-branch-hit="s5"]') as Element);
    expect(onPick).toHaveBeenCalledWith("s5");
  });

  it("the strip drawing has no branch hits", () => {
    const { container } = render(
      <ThreadDiagram strands={twoStrands()} hands={hands} activeEndId="s4" onPick={() => undefined} variant="strip" />,
    );
    expect(container.querySelector("[data-branch-hits]")).toBeNull();
    expect(container.querySelector("[data-branch-hit]")).toBeNull();
  });
});

describe("ThreadDiagram draw-on growth", () => {
  it("mounts undrawn and settles to drawn on the next frame", async () => {
    const { container } = render(
      <ThreadDiagram strands={threeStrands()} hands={hands} activeEndId={null} onPick={() => undefined} />,
    );
    const first = container.querySelector('[data-diagram-segment="b"]');
    expect(container.querySelectorAll("[data-draw-on-segment]")).toHaveLength(11);
    expect(first?.getAttribute("stroke-dashoffset")).toBe("100");
    expect(container.querySelector('[data-stitch-dot="c"]')?.getAttribute("class")).toContain("opacity-0");
    // Organic growth styles: eased (not linear) segments, dots still
    // scaled to nothing before their bloom.
    const segStyle = (first as unknown as HTMLElement | null)?.style;
    expect(segStyle?.transitionTimingFunction).toContain("cubic-bezier");
    expect(segStyle?.transitionTimingFunction).not.toContain("linear");
    const dotStyle = (
      container.querySelector('[data-stitch-dot="c"]') as unknown as HTMLElement | null
    )?.style;
    expect(dotStyle?.transform).toContain("scale(0)");
    await waitFor(() => {
      expect(container.querySelector('[data-diagram-segment="b"]')?.getAttribute("stroke-dashoffset")).toBe("0");
    });
  });

  it("plays one rising pad for the whole growth on open when sound is on, and not again on a strand switch", async () => {
    const fake = makeFakeSound();
    const view = render(
      <FakeSoundProvider api={fake.api}>
        <ThreadDiagram strands={twoStrands()} hands={hands} activeEndId={null} onPick={() => undefined} />
      </FakeSoundProvider>,
    );
    // Silent until the growth actually begins (a beat after it is seen).
    expect(fake.count("strand.draw")).toBe(0);
    await waitFor(() => expect(fake.count("strand.draw")).toBe(1));
    // The pad rises across the growth's total (1.8–2.4 s by depth).
    const pad = fake.plays.find((play) => play.name === "strand.draw");
    const padMs = pad?.opts?.durationMs ?? 0;
    expect(padMs).toBeGreaterThanOrEqual(1800);
    expect(padMs).toBeLessThanOrEqual(2400);
    view.rerender(
      <FakeSoundProvider api={fake.api}>
        <ThreadDiagram strands={twoStrands()} hands={hands} activeEndId="s5" onPick={() => undefined} />
      </FakeSoundProvider>,
    );
    await waitFor(() => {
      expect(view.container.querySelector('[data-lit-path="s5"]')).not.toBeNull();
    });
    expect(fake.count("strand.draw")).toBe(1);
  });

  it("does not replay the growth or its sound when the same strands remount (unfold)", async () => {
    const strands = twoStrands();
    const fake = makeFakeSound();
    const view = render(
      <FakeSoundProvider api={fake.api}>
        <ThreadDiagram strands={strands} hands={hands} activeEndId={null} onPick={() => undefined} />
      </FakeSoundProvider>,
    );
    await waitFor(() => expect(fake.count("strand.draw")).toBeGreaterThanOrEqual(1));
    view.unmount();
    const played = fake.count("strand.draw");
    const again = render(
      <FakeSoundProvider api={fake.api}>
        <ThreadDiagram strands={strands} hands={hands} activeEndId="s5" onPick={() => undefined} />
      </FakeSoundProvider>,
    );
    expect(again.container.querySelector("[data-draw-on-segment]")).toBeNull();
    expect(fake.count("strand.draw")).toBe(played);
  });

  it("grows again on a new visit (growKey), and not under the same visit", async () => {
    const strands = twoStrands();
    const fake = makeFakeSound();
    const first = render(
      <FakeSoundProvider api={fake.api}>
        <ThreadDiagram strands={strands} hands={hands} activeEndId={null} onPick={() => undefined} growKey="visit-1" />
      </FakeSoundProvider>,
    );
    await waitFor(() => expect(fake.count("strand.draw")).toBeGreaterThanOrEqual(1));
    first.unmount();
    const played = fake.count("strand.draw");

    const same = render(
      <FakeSoundProvider api={fake.api}>
        <ThreadDiagram strands={strands} hands={hands} activeEndId={null} onPick={() => undefined} growKey="visit-1" />
      </FakeSoundProvider>,
    );
    expect(same.container.querySelector("[data-draw-on-segment]")).toBeNull();
    same.unmount();
    expect(fake.count("strand.draw")).toBe(played);

    const again = render(
      <FakeSoundProvider api={fake.api}>
        <ThreadDiagram strands={strands} hands={hands} activeEndId={null} onPick={() => undefined} growKey="visit-2" />
      </FakeSoundProvider>,
    );
    expect(again.container.querySelectorAll("[data-draw-on-segment]").length).toBeGreaterThan(0);
    await waitFor(() => expect(fake.count("strand.draw")).toBeGreaterThan(played));
    again.unmount();
  });

  it("stays silent and fully drawn when sound is off, and when the caller turns the grow off", () => {
    const off = makeFakeSound({ setting: "off" });
    const first = render(
      <FakeSoundProvider api={off.api}>
        <ThreadDiagram strands={twoStrands()} hands={hands} activeEndId={null} onPick={() => undefined} />
      </FakeSoundProvider>,
    );
    expect(off.count("strand.draw")).toBe(0);
    first.unmount();

    const on = makeFakeSound();
    const second = render(
      <FakeSoundProvider api={on.api}>
        <ThreadDiagram strands={twoStrands()} hands={hands} activeEndId={null} onPick={() => undefined} animateDrawOn={false} />
      </FakeSoundProvider>,
    );
    expect(on.count("strand.draw")).toBe(0);
    expect(second.container.querySelector("[data-draw-on-segment]")).toBeNull();
    expect(second.container.querySelector('[data-stitch-dot="s3"]')?.getAttribute("class")).not.toContain("opacity-0");
  });
});

describe("ThreadDiagram reduced motion", () => {
  it("draws the lit path at once with no stagger", async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) =>
      ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList) as typeof window.matchMedia;
    try {
      const { container } = render(
        <ThreadDiagram strands={twoStrands()} hands={hands} activeEndId="s4" onPick={() => undefined} />,
      );
      await waitFor(() => {
        expect(container.querySelector('[data-lit-segment="s2"]')?.getAttribute("data-drawn")).toBe("true");
      });
      for (const node of container.querySelectorAll("[data-lit-segment]")) {
        expect(node.getAttribute("class")).not.toContain("delay-");
      }
    } finally {
      window.matchMedia = original;
    }
  });

  it("shows the whole map at once: no draw-on, no delays, no draw sound", () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) =>
      ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList) as typeof window.matchMedia;
    const fake = makeFakeSound();
    try {
      const { container } = render(
        <FakeSoundProvider api={fake.api}>
          <ThreadDiagram strands={twoStrands()} hands={hands} activeEndId={null} onPick={() => undefined} />
        </FakeSoundProvider>,
      );
      expect(container.querySelector("[data-draw-on-segment]")).toBeNull();
      expect(container.querySelector('[data-diagram-segment="s2"]')?.getAttribute("stroke-dashoffset")).toBeNull();
      for (const node of container.querySelectorAll("[data-diagram-segment]")) {
        expect(node.getAttribute("class")).not.toContain("delay-");
      }
      expect(container.querySelector('[data-stitch-dot="s3"]')?.getAttribute("class")).not.toContain("opacity-0");
      expect(fake.count("strand.draw")).toBe(0);
    } finally {
      window.matchMedia = original;
    }
  });
});

describe("ThreadDiagram strip", () => {
  it("renders the upright miniature beside the read strand's count as one see-all-strands button, with no endings or header", () => {
    const onUnfold = vi.fn();
    const { container } = render(
      <ThreadDiagram
        strands={threeStrands()}
        hands={hands}
        activeEndId="h"
        onPick={() => undefined}
        variant="strip"
        onUnfold={onUnfold}
      />,
    );
    expect(container.querySelector("[data-thread-diagram]")).toBeNull();
    expect(screen.queryByText("this thread splits here.")).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(container.querySelector("[data-thread-diagram-svg]")).not.toBeNull();
    // Beside the miniature: the read strand's count only (F21) — the
    // fork chooser names the strand; the strip no longer repeats it.
    expect(screen.queryByText("In spring i wove the...")).toBeNull();
    expect(screen.getByText("8 stitches. knotted.")).toBeTruthy();
    // At 64px only the opening and ending dots survive (no smudge).
    expect(container.querySelectorAll("[data-stitch-dot]")).toHaveLength(4);
    expect(screen.getByText("see all strands.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("see all strands."));
    expect(onUnfold).toHaveBeenCalledOnce();
    // A tap anywhere on the strip — the miniature itself — also unfolds.
    fireEvent.click(container.querySelector("[data-thread-diagram-svg]") as Element);
    expect(onUnfold).toHaveBeenCalledTimes(2);
  });

  it("rests without a button when no unfold handler is given, and renders nothing unsplit", () => {
    const { container } = render(
      <ThreadDiagram strands={twoStrands()} hands={hands} activeEndId="s5" onPick={() => undefined} variant="strip" />,
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText("see all strands.")).toBeNull();
    expect(screen.getByText(/4 stitches\./)).toBeTruthy();
    expect(container.querySelector("[data-thread-diagram-svg]")).not.toBeNull();
    const single = render(
      <ThreadDiagram
        strands={[twoStrands()[0] ?? []]}
        hands={hands}
        activeEndId={null}
        onPick={() => undefined}
        variant="strip"
        onUnfold={() => undefined}
      />,
    );
    expect(single.container.querySelector("[data-thread-diagram-svg]")).toBeNull();
  });
});
