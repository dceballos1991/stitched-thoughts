// og:locale shaping (seo-B): Open Graph wants language_TERRITORY
// ("es_ES"), thread languages are bare primary subtags, and an
// undetermined thread ("und") must omit the tag entirely rather than
// claim a locale nobody verified. No hreflang ever: one thread is one
// text in one language at one URL (plan S5).

import { primaryLanguageSubtag } from "@/domain/rules";

/** "es" -> "es_ES"; "und", "", and unknown codes -> undefined (omit the tag). */
export function ogLocale(lang: string): string | undefined {
  const primary = primaryLanguageSubtag(lang);
  if (primary === "" || primary === "und") {
    return undefined;
  }
  try {
    const maximized = new Intl.Locale(primary).maximize();
    const territory = maximized.region;
    if (territory === undefined || territory === "") {
      return undefined;
    }
    return `${primary}_${territory}`;
  } catch {
    return undefined;
  }
}
