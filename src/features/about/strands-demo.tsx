"use client";

// The strand map, drawing itself once as it scrolls in (ST1): the
// opening knot, two strands parting at the third stitch, tassels at
// the fringe. Pick an ending — a card below, or a curve above — and
// its path lights from tassel to knot while the other strand slackens.
// This is the thread page's own diagram over the demo thread above.

import { useMemo, useState, type ReactNode } from "react";
import { threadColors } from "@/domain/rules";
import { ThreadDiagram, diagramStrandsFromThread } from "@/ui";
import { STRANDS_THREAD } from "./demo-data";

export function StrandsDemo(): ReactNode {
  const strands = useMemo(() => diagramStrandsFromThread(STRANDS_THREAD), []);
  const hands = useMemo(() => threadColors(STRANDS_THREAD), []);
  const firstEnd = strands[0]?.endStitchId ?? "";
  const [activeEndId, setActiveEndId] = useState(firstEnd);

  return (
    <ThreadDiagram
      strands={strands}
      hands={hands}
      activeEndId={activeEndId}
      onPick={setActiveEndId}
      variant="full"
      growKey="about-strands-demo"
    />
  );
}
