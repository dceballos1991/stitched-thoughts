"use client";

// "languages I read" (round 3, decision 3): a quiet checkbox list of the
// common languages, plus "all languages". An empty stored list means all
// languages; while it is empty the boxes show the browser's languages as
// the preselection, standing ready the moment "all languages" is unticked.
import { useMemo, type ReactNode } from "react";
import {
  COMMON_LANGUAGES,
  browserReadLanguages,
  languageName,
  normalizeReadLanguages,
} from "@/domain/rules";
import { Checkbox, CheckboxIndicator, Text } from "@/ui";

/**
 * The common reading languages (code#10): the one shared domain list,
 * union of the /me twenty and the composer picker's twenty-four, so a
 * language either surface can store is a box here too.
 */
export const COMMON_READ_LANGUAGES: readonly string[] = COMMON_LANGUAGES;

export { browserReadLanguages };

type LanguageOption = { code: string; name: string };

function languageOptions(): LanguageOption[] {
  return COMMON_READ_LANGUAGES.map((code) => ({
    code,
    name: languageName(code).toLowerCase(),
  })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * The quiet multi-select. `value` is the stored list ([] = all languages);
 * `onChange` persists a new one. Codes outside the common list are kept
 * untouched when individual boxes toggle.
 */
export function ReadLanguagesControl({
  value,
  onChange,
}: {
  value: readonly string[];
  onChange: (langs: string[]) => void;
}): ReactNode {
  const options = useMemo(() => languageOptions(), []);
  const stored = normalizeReadLanguages(value);
  const allSelected = stored.length === 0;
  const browser = browserReadLanguages();
  const checked = new Set(
    allSelected ? browser : stored,
  );
  const extras = stored.filter((code) => !COMMON_READ_LANGUAGES.includes(code));

  // Unticking "all languages" stores the browser preselection. When none
  // of it is on the common list (code#10: a browser outside the twenty-four),
  // the browser primaries stand verbatim instead of materializing to [],
  // which would mean all languages again and leave "all" untickable.
  const materialized = (): string[] => {
    const inCommon = options
      .filter((option) => browser.includes(option.code))
      .map((option) => option.code);
    return inCommon.length > 0 ? inCommon : [...browser];
  };

  const handleAll = (next: boolean): void => {
    if (next) {
      onChange([]);
    } else {
      const picked = materialized();
      // R10: never land on an empty pick, which would mean all again.
      if (picked.length > 0) {
        onChange(picked);
      }
    }
  };

  const handleOne = (code: string, next: boolean): void => {
    const base = new Set(allSelected ? materialized() : stored);
    if (next) {
      base.add(code);
    } else {
      base.delete(code);
    }
    const ordered = options
      .filter((option) => base.has(option.code))
      .map((option) => option.code);
    const result = [...ordered, ...extras.filter((extra) => base.has(extra))];
    // Ruling R10: unticking the last language keeps one instead of
    // silently flipping to all languages ([]).
    if (result.length === 0) {
      return;
    }
    onChange(result);
  };

  const rowClass =
    "flex min-h-11 cursor-pointer items-center gap-3 font-mono text-ui text-ink-soft";
  // While "all languages" holds, the preselection rows stand disabled
  // and visibly faint (UXME-05), boxes included.
  const disabledRowClass =
    "flex min-h-11 cursor-default items-center gap-3 font-mono text-ui text-ink-faint";
  const checkedCount = allSelected
    ? checked.size
    : stored.filter((code) => COMMON_READ_LANGUAGES.includes(code)).length + extras.length;
  const showingNames = stored.map((code) => languageName(code).toLowerCase()).join(", ");

  return (
    <div className="flex flex-col gap-1">
      <label className={rowClass}>
        <Checkbox
          checked={allSelected}
          onCheckedChange={(next) => handleAll(next === true)}
          aria-label="all languages"
        >
          <CheckboxIndicator />
        </Checkbox>
        all languages
      </label>
      <div className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
        {options.map((option) => {
          // The last checked language stays ticked and disabled (R10):
          // one language always shows, never a silent flip to all.
          const isSoleChecked =
            !allSelected && checked.has(option.code) && checkedCount === 1;
          const rowDisabled = allSelected || isSoleChecked;
          return (
            <label
              key={option.code}
              className={rowDisabled && allSelected ? disabledRowClass : rowClass}
            >
              <Checkbox
                checked={checked.has(option.code)}
                disabled={rowDisabled}
                className={
                  allSelected ? "opacity-40" : isSoleChecked ? "data-disabled:text-paper" : undefined
                }
                onCheckedChange={(next) => handleOne(option.code, next === true)}
                aria-label={option.name}
              >
                <CheckboxIndicator />
              </Checkbox>
              {option.name}
            </label>
          );
        })}
      </div>
      <Text variant="meta" className="text-ink-faint">
        {allSelected
          ? "every language is showing."
          : `showing ${showingNames}. threads in other languages stay out of your feeds.`}
      </Text>
    </div>
  );
}
