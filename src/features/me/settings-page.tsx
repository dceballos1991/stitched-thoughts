"use client";

// /settings: everything configurable in one place — profile (pen
// name + hand), reading (languages i read, collapsed to its resting
// line), letters, account (timezone, sessions, passkeys, sign out)
// and safety and terms. A left section nav on wide screens, a
// scrolling row on phones, one column of sections beside it.
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useClient, useClientMode, useSignInGate, useStitched } from "@/data/provider";
import { languageName, normalizeReadLanguages } from "@/domain/rules";
import { Button, Glyph, Text, useToast } from "@/ui";
import { HandMarkView } from "@/features/hand";
import { LetterPreferences } from "@/features/letters";
import { ReadLanguagesControl } from "./languages";
import { HandMarkControl, ProfileNoteControl, SessionsControl, TimezoneControl } from "./profile";

const NAV: { href: string; label: string }[] = [
  { href: "#profile", label: "profile" },
  { href: "#reading", label: "reading" },
  { href: "#letters", label: "letters" },
  { href: "#account", label: "account" },
  { href: "#safety", label: "safety" },
];

const SAFETY_ROWS: { href: string; label: string; gloss: string }[] = [
  { href: "/safety", label: "safety.", gloss: "reporting and blocking, in plain words." },
  { href: "/privacy", label: "privacy.", gloss: "what is collected, and what never is." },
  { href: "/terms", label: "terms.", gloss: "the agreement you write by." },
];

function SectionHeading({
  id,
  title,
  intro,
}: {
  id: string;
  title: string;
  intro?: string;
}): ReactNode {
  return (
    <div id={id} className="flex scroll-mt-24 flex-col gap-2">
      <Text as="h2" variant="micro">
        {title}
      </Text>
      {intro ? (
        <Text variant="meta" className="max-w-md text-ink-soft">
          {intro}
        </Text>
      ) : null}
    </div>
  );
}

const railLinkClass =
  "inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap px-3 font-mono text-meta text-ink-soft transition-colors duration-quick ease-ink hover:text-ink active:text-ink sm:min-h-9 sm:px-2";

export function SettingsPage(): ReactNode {
  const client = useClient();
  const mode = useClientMode();
  const gate = useSignInGate();
  const router = useRouter();
  const toast = useToast();
  const me = useStitched((state) => state.me);
  const ready = useStitched((state) => state.ready);
  const readLanguages = useStitched((state) => state.readLanguages);
  const [showLanguages, setShowLanguages] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  if (!ready) {
    return null;
  }

  const saveReadLanguages = (langs: string[]): void => {
    void client.setReadLanguages(langs).catch(() => {
      toast("something went wrong. try again.");
    });
  };

  const storedLanguages = normalizeReadLanguages(readLanguages);
  const languagesSummary =
    storedLanguages.length === 0
      ? "all languages."
      : `${storedLanguages.map((code) => languageName(code).toLowerCase()).join(", ")}.`;

  const signOut = async (): Promise<void> => {
    setSigningOut(true);
    try {
      await client.signOut();
      router.replace("/me");
      router.refresh();
    } catch {
      toast("something went wrong. try again.");
      setSigningOut(false);
    }
  };

  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-3">
        <Text as="h1" variant="display">
          settings.
        </Text>
        <Text variant="meta" className="max-w-md text-ink-soft">
          your hand, your languages, your letters, and your account.
        </Text>
      </div>

      <div className="flex flex-col gap-12 sm:flex-row sm:gap-12">
        <nav
          aria-label="settings sections"
          className="flex gap-1 overflow-x-auto border-b border-rule pb-3 sm:sticky sm:top-24 sm:w-44 sm:shrink-0 sm:flex-col sm:self-start sm:overflow-visible sm:border-b-0 sm:pb-0"
        >
          <Link href="/me" className={railLinkClass}>
            <Glyph name="arrow-right" />
            your page
          </Link>
          {NAV.map((item) => (
            <a key={item.href} href={item.href} className={railLinkClass}>
              <Glyph name="arrow-right" />
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex min-w-0 flex-1 flex-col gap-8">
          <section aria-label="profile" className="flex flex-col gap-5">
            <SectionHeading id="profile" title="profile." />
            {me === null ? (
              <div className="flex flex-col items-start gap-3">
                <Text variant="meta" className="text-ink-soft">
                  sign in to draw your hand and keep your settings with your pen name.
                </Text>
                <Button variant="secondary" size="sm" glyph="arrow-right" onClick={() => void gate.requestSignIn()}>
                  sign in
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-5">
                <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
                  <Text variant="title">{me.penName}</Text>
                  {me.handMark ? (
                    <HandMarkView mark={me.handMark} penName={me.penName} size="profile" className="w-24 shrink-0" />
                  ) : null}
                </div>
                <HandMarkControl mark={me.handMark ?? null} />
                <div className="flex flex-col gap-3">
                  <Text variant="micro">your note</Text>
                  <Text variant="meta" className="text-ink-soft">
                    a short note that rests under your pen name, for whoever finds your page.
                  </Text>
                  <ProfileNoteControl />
                </div>
              </div>
            )}
          </section>

          <section aria-label="reading" className="flex scroll-mt-24 flex-col gap-5 border-t border-rule pt-8">
            <SectionHeading id="reading" title="reading." />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Text variant="ui" className="text-ink-soft">
                {languagesSummary}
              </Text>
              <Button
                type="button"
                variant="muted"
                size="sm"
                glyph={showLanguages ? "x" : "chevron-down"}
                className="-ml-3"
                aria-expanded={showLanguages}
                onClick={() => setShowLanguages((show) => !show)}
              >
                {showLanguages ? "hide." : "change."}
              </Button>
            </div>
            {showLanguages ? (
              <ReadLanguagesControl value={readLanguages} onChange={saveReadLanguages} />
            ) : null}
          </section>

          {me === null ? (
            <section aria-label="letters" className="flex scroll-mt-24 flex-col gap-5 border-t border-rule pt-8">
              <SectionHeading id="letters" title="letters." />
              <Text variant="meta" className="text-ink-soft">
                letters begin once you sign in. nothing sends by default.
              </Text>
            </section>
          ) : (
            <div id="letters" className="scroll-mt-24">
              <LetterPreferences />
            </div>
          )}

          <section aria-label="account" className="flex scroll-mt-24 flex-col gap-8 border-t border-rule pt-8">
            <SectionHeading
              id="account"
              title="account."
              intro="your spool day, your devices, and your passkeys."
            />
            {me === null ? (
              <Text variant="meta" className="text-ink-soft">
                sign in to see your sessions and passkeys.
              </Text>
            ) : mode === "http" ? (
              <>
                <TimezoneControl />
                <SessionsControl />
              </>
            ) : (
              <Text variant="meta" className="text-ink-soft">
                this demo signs in on this device only. sessions and passkeys arrive with the
                real sign-in.
              </Text>
            )}
            {me !== null ? (
              <div className="flex flex-col gap-3 border-t border-rule pt-6">
                <Text variant="micro">sign out.</Text>
                <Text variant="meta" className="text-ink-soft">
                  your threads stay where you left them. sign back in any time.
                </Text>
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    glyph="arrow-up-right"
                    disabled={signingOut}
                    onClick={() => void signOut()}
                  >
                    sign out
                  </Button>
                </div>
              </div>
            ) : null}
          </section>

          <section aria-label="safety" className="flex scroll-mt-24 flex-col gap-5 border-t border-rule pt-8">
            <SectionHeading id="safety" title="safety." />
            <ul className="flex flex-col divide-y divide-rule">
              {SAFETY_ROWS.map((row) => (
                <li key={row.href}>
                  <Link
                    href={row.href}
                    className="group flex min-h-11 flex-col justify-center gap-0.5 rounded-xs py-2.5 transition-colors duration-calm ease-ink hover:bg-ink-wash focus-visible:bg-ink-wash"
                  >
                    <span className="inline-flex items-center gap-1.5 font-mono text-ui text-ink-soft transition-colors duration-quick ease-ink group-hover:text-ink">
                      <Glyph name="arrow-right" />
                      {row.label}
                    </span>
                    <span className="font-mono text-micro text-ink-faint">{row.gloss}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
