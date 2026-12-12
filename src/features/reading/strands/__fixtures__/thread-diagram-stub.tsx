// Test-fixture placeholder for ST1's <ThreadDiagram> (src/ui/thread-diagram,
// built in parallel by ST1). Tests mock "@/ui/thread-diagram" with this stub
// so ST2's thread page can be exercised before ST1 lands. Delete the mock
// wiring (and this file) once ST1 merges; production code never imports it.
export type ThreadDiagramStubProps = {
  strands: { endStitchId: string; stitchIds: string[]; knotted: boolean }[];
  hands: { stitchId: string; parentStitchId: string | null; colorIndex: number }[];
  activeEndId: string | null;
  onPick: (endStitchId: string) => void;
  variant: "full" | "strip";
};

export function ThreadDiagram({ strands, hands, activeEndId, onPick, variant }: ThreadDiagramStubProps) {
  return (
    <div data-thread-diagram-stub="" data-variant={variant} data-active-end={activeEndId ?? ""}>
      {strands.map((strand) => (
        <button
          key={strand.endStitchId}
          type="button"
          data-diagram-end={strand.endStitchId}
          aria-pressed={activeEndId === strand.endStitchId}
          onClick={() => onPick(strand.endStitchId)}
        >
          {`ending ${strand.endStitchId} · ${strand.stitchIds.length} stitches${strand.knotted ? " · knotted" : ""}`}
        </button>
      ))}
      <span data-diagram-hands="">{hands.map((hand) => hand.colorIndex).join(",")}</span>
    </div>
  );
}
