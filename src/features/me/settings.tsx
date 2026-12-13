"use client";

// Direction a /settings: everything configurable that left /me lives
// here in one calm column — your hand, the languages you read, your
// letters, your account (timezone, sessions, passkeys on the real
// backend), safety and terms, and sign out. Reached only behind the
// same ?me=a switch as the calm /me (the account menu links here only
// then); without the flag this page sends the writer back to /me.
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useClient, useClientMode, useStitched } from "@/data/provider";
import { languageName, normalizeReadLanguages } from "@/domain/rules";
import { Button, Text, useToast } from "@/ui";
import { HandMarkDialog, HandMarkView } from "@/features/hand";
import { LetterPreferences } from "@/features/letters";
import { ReadLanguagesControl } from "./languages";
import { SessionsControl, TimezoneControl } from "./profile";
import { mePrototypeFlagPresent, useMePrototype } from "./prototype";

function SettingsSection({
  id,
  title,
  children,
}: {
  id?: string;
  title: string;
  children: ReactNode;
}): ReactNode {
  return (
    <section id={id} className="flex scroll-mt-20 flex-col gap-5 border-t border-rule pt-8">
      <Text as="h2" variant="micro">
        {title}
      </Text>
      {children}
    </section>
  );
}

const quietLink =
  "inline-flex min-h-11 items-center font-mono text-ui text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline";

const SAFETY_ROWS: { href: string; label: string; gloss: string }[] = [
  { href: "/safety", label: "safety.", gloss: "reporting and blocking, in plain words." },
  { href: "/privacy", label: "privacy.", gloss: "what is collected, and what never is." },
  { href: "/terms", label: "terms.", gloss: "the agreement you write by." },
];

export function CalmSettingsPage(): ReactNode {
  const proto = useMePrototype();
  const client = useClient();
  const mode = useClientMode();
  const router = useRouter();
  const toast = useToast();
  const me = useStitched((state) => state.me);
  const ready = useStitched((state) => state.ready);
  const readLanguages = useStitched((state) => state.readLanguages);
  const [handOpen, setHandOpen] = useState(false);
  const [removingHand, setRemovingHand] = useState(false);
  const [showLanguages, setShowLanguages] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  // The switch decides: no flag, no settings page (the default site
  // has no /settings surface to fall back to, so /me is the way back).
  // The effect reads the flag directly rather than the hook value, so
  // the server-snapshot first paint (false) never redirects a writer
  // whose flag is in fact stored.
  useEffect(() => {
    if (!mePrototypeFlagPresent()) {
      router.replace("/me");
    }
  }, [router]);

  if (!proto || !ready) {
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

  const removeHandMark = async (): Promise<void> => {
    setRemovingHand(true);
    try {
      await client.setHandMark(null);
      toast("your hand mark is removed.");
    } catch {
      toast("something went wrong. try again.");
    } finally {
      setRemovingHand(false);
    }
  };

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
      <header className="flex flex-col gap-4">
        <div>
          <Link href="/me" className={quietLink}>
            your page.
          </Link>
        </div>
        <Text as="h1" variant="display">
          settings.
        </Text>
        <Text variant="meta" className="text-ink-soft">
          {me === null
            ? "the languages you read, and the agreements behind this place."
            : "your hand, your languages, your letters, and your account."}
        </Text>
      </header>

      {me !== null ? (
        <SettingsSection id="hand" title="your hand.">
          {me.handMark ? (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                <HandMarkView mark={me.handMark} penName={me.penName} size="note" />
                <Text variant="meta" className="text-ink-soft">
                  your hand mark signs your named stitches — beside them,
                  on your page, and in the colophon when a thread knots.
                </Text>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => setHandOpen(true)}>
                  redraw
                </Button>
                <Button
                  variant="quiet"
                  size="sm"
                  disabled={removingHand}
                  onClick={() => void removeHandMark()}
                >
                  remove
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-start gap-3">
              <Text variant="meta" className="text-ink-soft">
                no hand mark yet. draw one and it signs your named stitches —
                beside them, on your page, and in the colophon when a thread knots.
              </Text>
              <Button variant="secondary" size="sm" onClick={() => setHandOpen(true)}>
                draw your hand mark
              </Button>
            </div>
          )}
          <HandMarkDialog open={handOpen} onOpenChange={setHandOpen} />
        </SettingsSection>
      ) : null}

      <SettingsSection id="languages" title="languages i read.">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Text variant="ui" className="text-ink-soft">
            {languagesSummary}
          </Text>
          <Button
            type="button"
            variant="quiet"
            size="sm"
            aria-expanded={showLanguages}
            onClick={() => setShowLanguages((show) => !show)}
          >
            {showLanguages ? "hide." : "change."}
          </Button>
        </div>
        {showLanguages ? (
          <ReadLanguagesControl value={readLanguages} onChange={saveReadLanguages} />
        ) : null}
      </SettingsSection>

      {me !== null ? (
        <div id="letters" className="scroll-mt-20">
          <LetterPreferences />
        </div>
      ) : null}

      {me !== null ? (
        <SettingsSection id="account" title="account.">
          {mode === "http" ? (
            <div className="flex flex-col gap-10">
              <TimezoneControl />
              <SessionsControl />
            </div>
          ) : (
            <Text variant="meta" className="text-ink-soft">
              this demo signs in on this device only. sessions and passkeys
              arrive with the real sign-in.
            </Text>
          )}
        </SettingsSection>
      ) : null}

      <SettingsSection title="safety and terms.">
        <ul className="flex flex-col divide-y divide-rule">
          {SAFETY_ROWS.map((row) => (
            <li key={row.href}>
              <Link
                href={row.href}
                className="group flex min-h-11 flex-col justify-center gap-0.5 rounded-xs py-2.5 transition-colors duration-calm ease-ink hover:bg-ink-wash focus-visible:bg-ink-wash"
              >
                <span className="font-mono text-ui text-ink-soft decoration-rule-strong underline-offset-4 transition-colors duration-calm ease-ink group-hover:text-ink group-hover:underline">
                  {row.label}
                </span>
                <span className="font-mono text-micro text-ink-faint">{row.gloss}</span>
              </Link>
            </li>
          ))}
        </ul>
      </SettingsSection>

      {me !== null ? (
        <SettingsSection title="sign out.">
          <div className="flex flex-col items-start gap-3">
            <Text variant="meta" className="text-ink-soft">
              your threads stay where you left them. sign back in any time.
            </Text>
            <Button
              type="button"
              variant="secondary"
              disabled={signingOut}
              onClick={() => void signOut()}
            >
              sign out
            </Button>
          </div>
        </SettingsSection>
      ) : null}
    </div>
  );
}
