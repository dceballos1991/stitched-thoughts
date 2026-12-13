"use client";

// The header search entry (round 3, WP2; perf items 5+10): a quiet
// icon button and the "/" key (plus Cmd/Ctrl+K) open one
// ResponsiveDialog — a centred sheet on wide screens, the bottom
// drawer on phones. Typing sounds come from the ui Input;
// sheet.open and sheet.close come from the dialog itself. Five rows
// per group; see-all leads to the shareable /search page.
//
// A lazy sheet chunk was tried and measured slower to first open
// (~450ms fresh-page vs ~170ms static under 4x throttle, hover
// preload notwithstanding — see perf/results-perf-search.md), so
// the sheet stays statically imported; intent instead primes the
// suggestTags cache (hover/focus/keydown) so the empty state and
// first keystroke never wait on a cold fetch.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { useClient, useStitched } from "@/data/provider";
import { parseSearch } from "@/domain/rules";
import {
  IconButton,
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogTitle,
  useIsNarrow,
} from "@/ui";
import { SearchPanel } from "./search-panel";

const DIALOG_LIMIT = 5;

export function SearchDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): ReactNode {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [allLanguages, setAllLanguages] = useState(false);
  // Nothing survives an identity switch (plan 14b): a new account on
  // this device never inherits the previous reader's words.
  const meId = useStitched((state) => state.me?.id ?? null);
  const prevMeIdRef = useRef(meId);
  useEffect(() => {
    if (prevMeIdRef.current !== meId) {
      prevMeIdRef.current = meId;
      setQuery("");
      setAllLanguages(false);
    }
  }, [meId]);

  // Privacy F10: the sheet forgets its words when it closes, so one
  // reader's query is never handed to the next on a shared device.
  // Stable identity (item 10): memoized result rows keep rendering
  // while the same answers paint across keystrokes.
  const handleOpenChange = useCallback(
    (next: boolean): void => {
      if (!next) {
        setQuery("");
        setAllLanguages(false);
      }
      onOpenChange(next);
    },
    [onOpenChange],
  );
  const handleNavigate = useCallback((): void => {
    handleOpenChange(false);
  }, [handleOpenChange]);

  const narrow = useIsNarrow();
  return (
    <ResponsiveDialog open={open} onOpenChange={handleOpenChange}>
      {/* F-13: the phone drawer holds a stable three-quarter band while
          open (results scroll inside it) instead of resizing on every
          keystroke; the wide sheet stays content-height under its
          dvh cap, with the panel scrolling inside the same wrapper so
          tall result sets never push the title off-screen. */}
      <ResponsiveDialogContent className={narrow ? "h-3/4 max-h-dvh" : undefined}>
        <div className="flex items-start justify-between gap-3">
          <ResponsiveDialogTitle>search</ResponsiveDialogTitle>
          <ResponsiveDialogClose variant="muted" size="sm" glyph="x">
            close
          </ResponsiveDialogClose>
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <SearchPanel
            query={query}
            onQueryChange={setQuery}
            allLanguages={allLanguages}
            onAllLanguagesChange={setAllLanguages}
            limit={DIALOG_LIMIT}
            variant="dialog"
            enabled={open}
            onNavigate={handleNavigate}
            onSubmitQuery={() => {
              handleOpenChange(false);
              if (parseSearch(query).term.trim() !== "") {
                router.push(`/search?q=${encodeURIComponent(query)}`);
              }
            }}
          />
        </div>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

/**
 * The header slot: one search icon button, and "/" from anywhere that
 * is not already a text field. The sheet forgets its words on close
 * (privacy F10).
 */
export function SearchEntry(): ReactNode {
  const client = useClient();
  const [open, setOpen] = useState(false);

  // Intent (item 5): prime the empty-query tag suggestions before
  // the click/keystroke lands, so open + first keystroke never wait
  // on a cold fetch. The suggestTags cache (item 2) makes repeats
  // free; failures are ignored here — the panel reports its own.
  const warmIntent = (): void => {
    void client.suggestTags("").catch(() => {});
  };

  useEffect(() => {
    if (open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      const isSlash = event.key === "/";
      const isChord =
        (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k";
      if (!isSlash && !isChord) {
        return;
      }
      if (event.repeat || event.defaultPrevented) {
        return;
      }
      if (isSlash && (event.metaKey || event.ctrlKey || event.altKey)) {
        return;
      }
      const target = event.target as HTMLElement | null;
      // Never layer the search sheet over an open dialog (code#17):
      // any dialog still open in the document stands the shortcut
      // down. A dialog in its closing state (data-ending-style during
      // the exit, or aria-hidden) no longer counts (F-25), so "/"
      // right after Escape-close opens again instead of dying for
      // ~300ms with no feedback.
      const anyOpenDialog = [...document.querySelectorAll('[role="dialog"]')].some(
        (el) => !el.hasAttribute("data-ending-style") && el.getAttribute("aria-hidden") !== "true",
      );
      if (anyOpenDialog) {
        return;
      }
      // The text-field guard is for typing "/" as text; a Cmd/Ctrl+K
      // chord is never text, so it may open from a field (item 10).
      if (
        isSlash &&
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      warmIntent();
      setOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, client]);

  return (
    <>
      <IconButton
        aria-label="search"
        variant="quiet"
        className="-ml-2 size-11 shrink-0 focus-visible:-outline-offset-2 sm:ml-0 sm:w-auto sm:gap-1.5 sm:px-2"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        onPointerEnter={warmIntent}
        onFocus={warmIntent}
      >
        <Search className="size-4" aria-hidden="true" />
        <span aria-hidden="true" className="hidden font-mono text-micro text-ink-faint xl:inline">
          /
        </span>
      </IconButton>
      <SearchDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
