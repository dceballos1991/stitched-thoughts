"use client";

// The /me page (plan 14b): pen name, kept days, your threads (paged
// profile cards), kept threads and anonymous threads (whole threads
// fetched per-surface), hand mark, languages, following — plus the
// http-only timezone, sessions and passkey controls, the sound
// offer, and links to the safety/legal pages. Nothing reads the
// whole-corpus snapshot: named threads come from useProfilePage,
// keeps/anonymous from fetchThread / fetchMyAnonymousThreads, and
// the counts from getMyStats (anonymous count null without recent
// auth — the section then hides behind a re-auth prompt, never a
// fabricated 0). Own-endpoint data only (P4).
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import {
  useClient,
  useClientMode,
  useProfilePage,
  useSignInGate,
  useStitched,
} from "@/data/provider";
import { errorCode } from "@/data/errors";
import { keptDays, localDate } from "@/domain/rules";
import type { MyStats, Thread } from "@/domain/types";
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
  Text,
  useToast,
} from "@/ui";
// Server Actions wired directly from this surface (plan 14b step 7
// names them): the timezone guard and the session list have no
// StitchedClient method. Sign-out-everywhere rides the client so
// its store wipe runs (plan 14a).
import { setTimezone } from "@/lib/auth/set-timezone";
import { listMySessions, type MySessionInfo } from "@/lib/auth/sessions";
import { HandMarkDialog, HandMarkView } from "@/features/hand";
import { ThreadView } from "@/features/reading";
import { FeedCardView } from "@/features/reading/feed-card-view";
import { SoundOffer } from "@/features/gates/sound-offer";
import { FollowButton, PenNameLink } from "@/features/people";
import { LetterPreferences } from "@/features/letters";
import { KeptDays } from "./kept-days";
import { ReadLanguagesControl } from "./languages";

function Section({
  title,
  emptyText,
  isEmpty,
  children,
  id,
}: {
  title: string;
  emptyText: string;
  isEmpty: boolean;
  children: ReactNode;
  id?: string;
}): ReactNode {
  return (
    <section id={id} className="flex flex-col gap-6 border-t border-rule pt-8">
      <Text as="h2" variant="micro">
        {title}
      </Text>
      {isEmpty ? (
        <Text variant="meta" className="font-serif italic text-ink-soft">
          {emptyText}
        </Text>
      ) : children}
    </section>
  );
}

function ThreadList({ threads }: { threads: Thread[] }): ReactNode {
  if (threads.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-10">
      {threads.map((thread) => (
        <ThreadView key={thread.id} thread={thread} variant="card" />
      ))}
    </div>
  );
}

function stitchWord(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * "your writing — only you see this.": my live counts, anonymous work
 * included when recent auth allows it, as quiet mono lines. No big
 * numbers. A failed fetch leaves a quiet line instead of numbers.
 */
function YourWriting({ stats, failed }: { stats: MyStats | null; failed: boolean }): ReactNode {
  const lines: string[] =
    stats === null
      ? []
      : [
          `${stitchWord(stats.threadsStitched, "thread", "threads")} stitched.`,
          `${stitchWord(stats.namedStitches, "named stitch", "named stitches")}.`,
          // Null without recent auth: the line simply stays home.
          ...(stats.anonymousStitches !== null
            ? [`${stitchWord(stats.anonymousStitches, "anonymous stitch", "anonymous stitches")}.`]
            : []),
          `kept ${stats.keptCount} ${stats.keptCount === 1 ? "time" : "times"}.`,
        ];

  return (
    <section className="flex flex-col gap-6 border-t border-rule pt-8">
      <Text as="h2" variant="micro">
        your writing — only you see this.
      </Text>
      {lines.length > 0 ? (
        <div className="flex flex-col gap-2">
          {lines.map((line) => (
            <Text key={line} variant="meta" className="text-ink-soft">
              {line}
            </Text>
          ))}
        </div>
      ) : null}
      {failed ? (
        <Text variant="meta" className="text-ink-faint">
          your counts could not load. try again in a moment.
        </Text>
      ) : null}
    </section>
  );
}

function SafetyLinks(): ReactNode {
  const links: { href: string; label: string }[] = [
    { href: "/safety", label: "safety" },
    { href: "/privacy", label: "privacy" },
    { href: "/terms", label: "terms" },
  ];
  return (
    <Section title="safety and terms" emptyText="" isEmpty={false}>
      <ul className="flex flex-col">
        {links.map((link) => (
          <li key={link.href}>
            <Link
              href={link.href}
              className="inline-flex min-h-11 items-center font-mono text-ui text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline"
            >
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function timezoneOptions(): string[] {
  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] })
      .supportedValuesOf;
    if (typeof supported === "function") {
      const values = supported("timeZone");
      if (values.length > 0) {
        return values;
      }
    }
  } catch {
    /* fall through to the browser zone alone */
  }
  return [browserTimezone()];
}

/** Timezone control (http only): monthly-guarded, audited server-side. */
function TimezoneControl(): ReactNode {
  const toast = useToast();
  const [timezone, setTimezoneValue] = useState(browserTimezone);
  const [busy, setBusy] = useState(false);
  const timezones = useMemo(() => timezoneOptions(), []);

  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      await setTimezone({ timezone });
      toast("your timezone is saved.");
    } catch (error) {
      const code = errorCode(error);
      toast(
        code === "not-allowed"
          ? "timezone can change once a month. try again later."
          : code === "rate-limited"
            ? "too many tries. wait a moment and try again."
            : "something went wrong. try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="timezone" emptyText="" isEmpty={false}>
      <div className="flex flex-col gap-3">
        <Text variant="meta" className="text-ink-soft">
          your spool day follows this timezone. it can change once a month.
        </Text>
        <div className="flex flex-wrap items-center gap-3">
          <Select value={timezone} onValueChange={(next) => setTimezoneValue(next ?? timezone)}>
            <SelectTrigger aria-label="timezone">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {timezones.map((zone) => (
                <SelectItem key={zone} value={zone}>
                  {zone}
                  <SelectItemIndicator>
                    <Check className="size-4" strokeWidth={1.25} aria-hidden="true" />
                  </SelectItemIndicator>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => void save()}
          >
            save
          </Button>
        </div>
      </div>
    </Section>
  );
}

type PasskeyRow = { id: string; name?: string | null };

function base64UrlBytes(value: string): Uint8Array {
  return Uint8Array.from(
    atob(value.replace(/-/g, "+").replace(/_/g, "/")),
    (char) => char.charCodeAt(0),
  );
}

/**
 * Sessions + passkeys (http only). Enrol/delete ride the plugin
 * routes under /api/auth/passkey/* (recent-auth enforced server
 * side); sign-out-everywhere rides the client so the 14a store wipe
 * runs on its response, then the route refreshes (plan 14b).
 */
function SessionsControl(): ReactNode {
  const client = useClient();
  const toast = useToast();
  const router = useRouter();
  const [sessions, setSessions] = useState<MySessionInfo[] | null>(null);
  const [passkeys, setPasskeys] = useState<PasskeyRow[]>([]);
  const [busy, setBusy] = useState(false);

  const fetchPasskeys = useCallback(async (): Promise<PasskeyRow[]> => {
    try {
      const response = await fetch("/api/auth/passkey/list-user-passkeys", {
        credentials: "same-origin",
      });
      if (!response.ok) {
        return [];
      }
      return (await response.json()) as PasskeyRow[];
    } catch {
      return [];
    }
  }, []);
  const refreshPasskeys = useCallback(async (): Promise<void> => {
    setPasskeys(await fetchPasskeys());
  }, [fetchPasskeys]);

  useEffect(() => {
    let live = true;
    void listMySessions()
      .then((mine) => {
        if (live) {
          setSessions(mine);
        }
      })
      .catch(() => {
        if (live) {
          setSessions([]);
        }
      });
    void fetchPasskeys().then((rows) => {
      if (live) {
        setPasskeys(rows);
      }
    });
    return () => {
      live = false;
    };
  }, [fetchPasskeys]);

  const signOutEverywhere = async (): Promise<void> => {
    setBusy(true);
    try {
      await client.signOutEverywhere();
      router.refresh();
    } catch {
      toast("something went wrong. try again.");
    } finally {
      setBusy(false);
    }
  };

  const addPasskey = async (): Promise<void> => {
    setBusy(true);
    try {
      const generate = await fetch("/api/auth/passkey/generate-register-options", {
        credentials: "same-origin",
      });
      if (!generate.ok) {
        throw new Error("generate failed");
      }
      const raw = (await generate.json()) as {
        challenge: string;
        user: { id: string; name: string; displayName?: string };
        excludeCredentials?: { id: string; type?: string; transports?: string[] }[];
        [key: string]: unknown;
      };
      const options = {
        ...raw,
        challenge: base64UrlBytes(raw.challenge),
        user: { ...raw.user, id: base64UrlBytes(raw.user.id) },
        excludeCredentials: (raw.excludeCredentials ?? []).map((cred) => ({
          ...cred,
          id: base64UrlBytes(cred.id),
        })),
      } as unknown as PublicKeyCredentialCreationOptions;
      const credential = (await navigator.credentials.create({
        publicKey: options,
      })) as PublicKeyCredential | null;
      if (credential === null) {
        throw new Error("no credential");
      }
      const verify = await fetch("/api/auth/passkey/verify-registration", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ response: credential.toJSON(), name: "my passkey" }),
      });
      if (!verify.ok) {
        throw new Error("verify failed");
      }
      toast("passkey added.");
      await refreshPasskeys();
    } catch {
      toast("something went wrong. try again.");
    } finally {
      setBusy(false);
    }
  };

  const removePasskey = async (id: string): Promise<void> => {
    setBusy(true);
    try {
      const response = await fetch("/api/auth/passkey/delete-passkey", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!response.ok) {
        throw new Error("delete failed");
      }
      toast("passkey removed.");
      await refreshPasskeys();
    } catch {
      toast("something went wrong. try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="sessions and passkeys" emptyText="" isEmpty={false}>
      <div className="flex flex-col gap-4">
        {sessions === null || sessions.length === 0 ? (
          <Text variant="meta" className="text-ink-soft">
            your sessions could not load right now.
          </Text>
        ) : (
          <ul className="flex flex-col divide-y divide-rule">
            {sessions.map((session) => (
              <li key={session.id} className="flex flex-col gap-1 py-3">
                <Text variant="meta">
                  signed in {session.createdAt.slice(0, 10)}
                  {session.current ? " · this device" : ""}
                </Text>
                <Text variant="meta" className="text-ink-faint">
                  expires {session.expiresAt.slice(0, 10)}
                </Text>
              </li>
            ))}
          </ul>
        )}
        <div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => void signOutEverywhere()}
          >
            sign out everywhere
          </Button>
        </div>
        <div className="flex flex-col gap-3">
          <Text variant="meta" className="text-ink-soft">
            a passkey signs you in without a link. the link always works too.
          </Text>
          {passkeys.length > 0 ? (
            <ul className="flex flex-col divide-y divide-rule">
              {passkeys.map((passkey) => (
                <li key={passkey.id} className="flex items-center justify-between gap-4 py-3">
                  <Text variant="meta">{passkey.name ?? "passkey"}</Text>
                  <Button
                    type="button"
                    variant="quiet"
                    size="sm"
                    disabled={busy}
                    onClick={() => void removePasskey(passkey.id)}
                  >
                    remove
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void addPasskey()}
            >
              add a passkey
            </Button>
          </div>
        </div>
      </div>
    </Section>
  );
}

/** The /me page: pen name, kept days, your threads, kept threads, and who you follow. */
export function MePage(): ReactNode {
  const client = useClient();
  const mode = useClientMode();
  const gate = useSignInGate();
  const toast = useToast();
  const me = useStitched((state) => state.me);
  const ready = useStitched((state) => state.ready);
  const now = useStitched((state) => state.now);
  const readLanguages = useStitched((state) => state.readLanguages);
  const [handOpen, setHandOpen] = useState(false);
  const [removingHand, setRemovingHand] = useState(false);
  const [showLanguages, setShowLanguages] = useState(false);

  const myProfile = useProfilePage(me?.penName ?? "");

  // Live own counts (code#19 shape): refetch when the writing behind
  // them changes — keyed on spool, keeps and kept days, never on the
  // ticking clock.
  const statsKey =
    me === null
      ? ""
      : [
          me.id,
          me.penName,
          me.spoolByUnit.word,
          me.spoolByUnit.char,
          me.keeps.join(","),
          me.keptDates.join(","),
        ].join("|");
  const [statsState, setStatsState] = useState<{ key: string; stats: MyStats } | null>(null);
  const [statsFailedKey, setStatsFailedKey] = useState<string | null>(null);
  useEffect(() => {
    if (me === null || statsKey === "") {
      return;
    }
    let live = true;
    const key = statsKey;
    client
      .getMyStats()
      .then((mine) => {
        if (live) {
          setStatsState({ key, stats: mine });
          setStatsFailedKey((prev) => (prev === key ? null : prev));
        }
      })
      .catch(() => {
        if (live) {
          setStatsFailedKey(key);
          toast("something went wrong. try again.");
        }
      });
    return () => {
      live = false;
    };
  }, [client, me, statsKey, toast]);
  const stats =
    statsState !== null && statsState.key === statsKey ? statsState.stats : null;
  const statsFailed = statsFailedKey !== null && statsFailedKey === statsKey;

  // Kept threads: whole threads fetched per kept id, in keep order
  // (the corpus order the page always showed is creation order).
  const keepsKey = me?.keeps.join(",") ?? "";
  const [keptState, setKeptState] = useState<{ key: string; threads: Thread[] } | null>(null);
  useEffect(() => {
    if (me === null) {
      return;
    }
    let live = true;
    const key = keepsKey;
    const ids = keepsKey === "" ? [] : keepsKey.split(",");
    void Promise.all(ids.map((threadId) => client.fetchThread(threadId).catch(() => null)))
      .then((fetched) => {
        if (!live) {
          return;
        }
        const threads = fetched
          .filter((thread): thread is Thread => thread !== null)
          .sort((a, b) =>
            a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt.localeCompare(b.createdAt),
          );
        setKeptState({ key, threads });
      });
    return () => {
      live = false;
    };
  }, [client, me, keepsKey]);
  const keptThreads =
    keptState !== null && keptState.key === keepsKey ? keptState.threads : [];

  // Anonymous threads: only fetched once the count says recent auth
  // allows it (non-null); without it the section is the re-auth
  // prompt below, never a fabricated list.
  const anonAllowed = stats !== null && stats.anonymousStitches !== null;
  const anonKey = anonAllowed ? `${me?.id ?? ""}|${statsKey}` : "";
  const [anonState, setAnonState] = useState<{ key: string; threads: Thread[] } | null>(null);
  useEffect(() => {
    if (me === null || !anonAllowed || client.fetchMyAnonymousThreads === undefined) {
      return;
    }
    let live = true;
    const key = anonKey;
    void client
      .fetchMyAnonymousThreads()
      .then((threads) => {
        if (live) {
          setAnonState({ key, threads });
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, me, anonAllowed, anonKey]);
  const anonymousThreads =
    anonState !== null && anonState.key === anonKey ? anonState.threads : [];

  if (!ready) {
    return null;
  }

  const saveReadLanguages = async (langs: string[]): Promise<void> => {
    try {
      await client.setReadLanguages(langs);
    } catch {
      toast("something went wrong. try again.");
    }
  };

  const languagesSection = (
    <Section title="languages i read" emptyText="" isEmpty={false} id="languages">
      <ReadLanguagesControl
        value={readLanguages}
        onChange={(langs) => void saveReadLanguages(langs)}
      />
    </Section>
  );

  if (me === null) {
    // UXME-12: signed out, the sign-in act leads and languages rest
    // behind a closed disclosure below safety, not a 24-row wall.
    return (
      <div className="flex flex-col gap-12">
        <div className="flex flex-col gap-6">
          <Text as="h1" variant="display">
            your page
          </Text>
          <Text variant="meta">
            sign in to see your kept days, your threads, the threads you keep, your hand mark, and
            who you follow.
          </Text>
          <div>
            <Button
              variant="primary"
              className="min-h-11"
              onClick={() => void gate.requestSignIn()}
            >
              sign in
            </Button>
          </div>
        </div>
        <SafetyLinks />
        <section className="flex flex-col gap-6 border-t border-rule pt-8">
          <div>
            <Button
              type="button"
              variant="quiet"
              size="sm"
              className="min-h-11"
              aria-expanded={showLanguages}
              onClick={() => setShowLanguages((show) => !show)}
            >
              languages i read
            </Button>
          </div>
          {showLanguages ? (
            <ReadLanguagesControl
              value={readLanguages}
              onChange={(langs) => void saveReadLanguages(langs)}
            />
          ) : null}
        </section>
      </div>
    );
  }

  const kept = keptDays(me.keptDates, now);
  const today = localDate(now);
  const myCards = myProfile.profile?.threads ?? [];

  // Ruling R3: kept-days count only, never streak language ("in a
  // row"); every stat line ends with its period like the rest of /me.
  const keptLine = `${kept.total} kept ${kept.total === 1 ? "day" : "days"}.`;
  const freezesText = `${kept.freezesLeftThisMonth} ${kept.freezesLeftThisMonth === 1 ? "freeze" : "freezes"} left this month.`;
  const fromDate = me.keptDates.length > 0 ? [...me.keptDates].sort()[0] : today;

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

  return (
    <div className="flex flex-col gap-12">
      <div className="flex flex-col gap-8">
        <Text as="h1" variant="display">
          {me.penName}
        </Text>
        <nav aria-label="on this page" className="flex flex-wrap gap-x-5">
          {[
            { href: "#kept", label: "kept days" },
            { href: "#hand", label: "your hand" },
            { href: "#languages", label: "languages i read" },
            { href: "#following", label: "following" },
          ].map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="inline-flex min-h-11 items-center font-mono text-meta text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline"
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div id="kept" className="flex flex-col gap-4">
          <KeptDays month={kept.month} today={today} fromDate={fromDate} />
          <div className="flex flex-col gap-2">
            <Text variant="meta" className="text-ink-faint">
              {freezesText}
            </Text>
            <Text variant="meta">{keptLine}</Text>
            {kept.total === 0 ? (
              <div>
                <Link
                  href="/"
                  className="inline-flex min-h-11 items-center font-mono text-ui text-ink-soft underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline"
                >
                  start a thread
                </Link>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <YourWriting stats={stats} failed={statsFailed} />

      <section id="hand" className="flex flex-col gap-6 border-t border-rule pt-8">
        <Text as="h2" variant="micro">
          your hand
        </Text>
        {me.handMark ? (
          <>
            <HandMarkView mark={me.handMark} penName={me.penName} size="profile" />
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
          </>
        ) : (
          <>
            <Text variant="meta" className="font-serif italic text-ink-soft">
              no hand mark yet. draw one if you like — it shows beside your named stitches.
            </Text>
            <div>
              <Button variant="secondary" size="sm" onClick={() => setHandOpen(true)}>
                make your hand mark
              </Button>
            </div>
          </>
        )}
        <HandMarkDialog open={handOpen} onOpenChange={setHandOpen} />
      </section>

      {/* UXME-11/F-31: the sound offer sits below your hand, out of
          the kept-days and private-counts opening. The button's
          primary→secondary demotion lives in gates (cross-package). */}
      <SoundOffer />

      <Section
        title="your threads"
        emptyText={
          anonymousThreads.length > 0
            ? "no named stitches yet. anonymous stitches rest below."
            : "you have not stitched a thread yet."
        }
        isEmpty={myProfile.status === "ready" && myCards.length === 0}
      >
        <div className="flex flex-col divide-y divide-rule">
          {myCards.map((card) => (
            <div key={card.id} className="py-10 first:pt-4 last:pb-2">
              <FeedCardView card={card} />
            </div>
          ))}
        </div>
      </Section>

      {stats !== null && stats.anonymousStitches === null ? (
        <Section
          title="your anonymous stitches — only you see these."
          emptyText=""
          isEmpty={false}
        >
          <Text variant="meta" className="text-ink-soft">
            sign in again to see your anonymous stitches. it takes a fresh link.
          </Text>
          <div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void gate.requestSignIn()}
            >
              sign in again
            </Button>
          </div>
        </Section>
      ) : (
        <Section
          title="your anonymous stitches — only you see these."
          emptyText="you have no anonymous stitches yet."
          isEmpty={anonAllowed && anonymousThreads.length === 0 && anonState !== null}
        >
          <ThreadList threads={anonymousThreads} />
        </Section>
      )}

      <Section
        title="kept threads"
        emptyText="threads you keep rest here."
        isEmpty={keptState !== null && keptState.key === keepsKey && keptThreads.length === 0}
      >
        <ThreadList threads={keptThreads} />
      </Section>

      {languagesSection}

      {mode === "http" ? (
        <>
          <TimezoneControl />
          <SessionsControl />
        </>
      ) : null}

      <Section
        id="following"
        title="following"
        emptyText="pen names you follow rest here."
        isEmpty={me.following.length === 0}
      >
        {me.following.length === 0 ? null : (
          <ul className="flex flex-col divide-y divide-rule">
            {me.following.map((penName) => (
              <li key={penName} className="flex items-center justify-between gap-4 py-3">
                <PenNameLink penName={penName} className="font-mono text-ui" />
                <FollowButton penName={penName} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      <LetterPreferences />
      <SafetyLinks />
    </div>
  );
}
