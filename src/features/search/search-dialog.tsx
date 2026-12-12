"use client";

// The header search entry (round 3, WP2): a quiet icon button and the
// "/" key open one ResponsiveDialog — a centred sheet on wide screens,
// the bottom drawer on phones. Typing sounds come from the ui Input;
// sheet.open and sheet.close come from the dialog itself. Five rows per
// group; see-all leads to the shareable /search page.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { useStitched } from "@/data/provider";
import { parseSearch } from "@/domain/rules";
import {
  IconButton,
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogTitle,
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
  const handleOpenChange = (next: boolean): void => {
    if (!next) {
      setQuery("");
      setAllLanguages(false);
    }
    onOpenChange(next);
  };

  return (
    <ResponsiveDialog open={open} onOpenChange={handleOpenChange}>
      <ResponsiveDialogContent>
        <div className="flex items-start justify-between gap-3">
          <ResponsiveDialogTitle>search</ResponsiveDialogTitle>
          <ResponsiveDialogClose variant="quiet" size="sm">
            close
          </ResponsiveDialogClose>
        </div>
        <SearchPanel
          query={query}
          onQueryChange={setQuery}
          allLanguages={allLanguages}
          onAllLanguagesChange={setAllLanguages}
          limit={DIALOG_LIMIT}
          variant="dialog"
          enabled={open}
          onNavigate={() => handleOpenChange(false)}
          onSubmitQuery={() => {
            handleOpenChange(false);
            if (parseSearch(query).term.trim() !== "") {
              router.push(`/search?q=${encodeURIComponent(query)}`);
            }
          }}
        />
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
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.key !== "/" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.repeat ||
        event.defaultPrevented
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      // Never layer the search sheet over an open dialog (code#17): a
      // dialog that already claimed the key, focus inside a dialog, or
      // any open dialog in the document all stand the shortcut down.
      if (target !== null && typeof target.closest === "function" && target.closest('[role="dialog"]') !== null) {
        return;
      }
      if (document.querySelector('[role="dialog"]') !== null) {
        return;
      }
      if (
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <>
      <IconButton
        aria-label="search"
        variant="quiet"
        className="-ml-1 size-11 shrink-0 sm:ml-0"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Search className="size-4" aria-hidden="true" />
      </IconButton>
      <SearchDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
