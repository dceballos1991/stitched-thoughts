// TEMPORARY (ST2, strands round): ambient types for ST1's
// `@/ui/thread-diagram`, which lands in parallel on st/1. ST2 imports
// <ThreadDiagram> by the props agreed in the binding plan
// (`strands`, `hands`, `activeEndId`, `onPick`, `variant`) and defines the
// model shapes here and in `./model`. Delete this file when ST1 merges —
// its own types then govern, and any mismatch is a contract fix in ST2.
declare module "@/ui/thread-diagram" {
  import type { ComponentType } from "react";
  import type { DiagramHand, DiagramStrand, ThreadDiagramProps } from "./model";

  export type { DiagramHand, DiagramStrand, ThreadDiagramProps };
  export const ThreadDiagram: ComponentType<ThreadDiagramProps>;
}
