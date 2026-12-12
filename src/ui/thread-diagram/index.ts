export { ThreadDiagram, type ThreadDiagramProps } from "./thread-diagram";
export {
  diagramStrandsFromThread,
  strandCountLabel,
  strandLead,
  type DiagramStrand,
  type DiagramStitch,
  type ThreadDiagramVariant,
} from "./model";
export {
  FULL_METRICS,
  STRIP_METRICS,
  layoutDiagram,
  openingKnotPath,
  segmentPath,
  segmentDrawOrder,
  sharedPrefixOf,
  type DiagramLayout,
  type DiagramMetrics,
  type DiagramPoint,
} from "./layout";
