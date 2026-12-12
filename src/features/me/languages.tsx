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
      onChange(materialized());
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
    onChange([...ordered, ...extras.filter((extra) => base.has(extra))]);
  };

  const rowClass =
    "flex min-h-11 cursor-pointer items-center gap-3 font-mono text-ui text-ink-soft";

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
        {options.map((option) => (
          <label key={option.code} className={rowClass}>
            <Checkbox
              checked={checked.has(option.code)}
              disabled={allSelected}
              onCheckedChange={(next) => handleOne(option.code, next === true)}
              aria-label={option.name}
            >
              <CheckboxIndicator />
            </Checkbox>
            {option.name}
          </label>
        ))}
      </div>
      <Text variant="meta" className="text-ink-faint">
        {allSelected
          ? "every language is showing."
          : "threads in other languages stay out of your feeds."}
      </Text>
    </div>
  );
}
