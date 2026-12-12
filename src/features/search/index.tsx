// Universal search (round 3, WP2): the header entry and sheet, and the
// /search page. Results always come from client.search; this feature
// only arranges them.
export { SearchEntry, SearchDialog } from "./search-dialog";
export { SearchPage } from "./search-page";
export { SearchPanel } from "./search-panel";
export {
  HighlightedText,
  NoResultsLine,
  ResultsGroups,
  SearchStartPoints,
  resultCountText,
  scopeLineFor,
  searchRowId,
  type SearchResultKind,
  type TruncatedGroups,
} from "./results";
