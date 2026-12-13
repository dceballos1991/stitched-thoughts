"use client";

// /me: one calm column. Identity first (pen name, hand mark, one
// short line), then the kept-days record, then your writing,
// kept threads and following as quiet lists with worded counts.
// Everything configurable — hand editing, languages, letters,
// account, safety, sign out — lives on /settings; the hand pad
// opens right here to draw a first mark or redraw a drawn one.
// Data rides owner-only
// seams: useProfilePage for named threads, fetchThread for keeps,
// getPrivateStats for the day record, fetchMyAnonymousThreads in
// parallel but shown only once recent auth allows it. Snapshot-first
// (perf-nav): the known account paints at once and each section
// shows a quiet shell until its own read lands.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import {
  useClient,
  useProfilePage,
  useSignInGate,
  useStitched,
} from "@/data/provider";
import { StitchedError, errorCode } from "@/data/errors";
import {
  PROFILE_NOTE_MAX_GRAPHEMES,
  countGraphemes,
  keptDays,
  localDate,
  normalizeProfileNote,
  profileNoteProblem,
} from "@/domain/rules";
import type { FeedCard, HandMark, Thread } from "@/domain/types";
import type { PrivateStats } from "@/data/client";
import {
  Button,
  Glyph,
  Textarea,
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
  Text,
  textActionClass,
  textActionMutedClass,
  useToast,
} from "@/ui";
// Server Actions wired directly from this surface (plan 14b step 7
// names them): the timezone guard and the session list have no
// StitchedClient method. Sign-out-everywhere rides the client so
// its store wipe runs (plan 14a).
import { setTimezone } from "@/lib/auth/set-timezone";
import { listMySessions, type MySessionInfo } from "@/lib/auth/sessions";
import { HandMarkDialog, HandMarkView } from "@/features/hand";
import { MeShell, SectionBlank } from "@/features/reading/shells";
import { FollowButton, PenNameLink } from "@/features/people";
import { ago, truncateWords } from "../reading/format";
import { RecordCalendar } from "./record-calendar";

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
export function TimezoneControl(): ReactNode {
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
    <div className="flex flex-col gap-3">
      <Text variant="micro">timezone</Text>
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
export function SessionsControl(): ReactNode {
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
    <div className="flex flex-col gap-4">
      <Text variant="micro">sessions and passkeys</Text>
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
                    variant="muted"
                    size="sm"
                    glyph="x"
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
              glyph="plus"
              disabled={busy}
              onClick={() => void addPasskey()}
            >
              add a passkey
            </Button>
          </div>
        </div>
    </div>
  );
}

/**
 * The hand-mark control for /settings: one plain line on what the
 * mark does, then draw/redraw/remove. Owns its dialog state.
 */
export function HandMarkControl({ mark }: { mark: HandMark | null }): ReactNode {
  const client = useClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const remove = async (): Promise<void> => {
    setBusy(true);
    try {
      await client.setHandMark(null);
      toast("your hand mark is removed.");
    } catch {
      toast("something went wrong. try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Text variant="meta" className="text-ink-soft">
        {mark
          ? "your hand marks your named stitches, your page, and the colophon when a thread knots."
          : "no hand mark yet. draw a small mark and it signs your named stitches, your page, and the colophon."}
      </Text>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" size="sm" glyph="pencil" onClick={() => setOpen(true)}>
          {mark ? "redraw" : "draw your hand mark"}
        </Button>
        {mark ? (
          <Button
            type="button"
            variant="muted"
            size="sm"
            glyph="x"
            disabled={busy}
            onClick={() => void remove()}
          >
            remove
          </Button>
        ) : null}
      </div>
      <HandMarkDialog open={open} onOpenChange={setOpen} />
    </div>
  );
}

/**
 * The profile-note control (wave 8), shared by /me and /settings:
 * on /me it rests under the pen name — a quiet placeholder action
 * when empty, the note in serif with an edit door when kept.
 * Editing is inline: esc cancels, cmd/ctrl+enter saves, and saving
 * is optimistic — a refusal reopens the editor with the words
 * intact and says why, quietly.
 */
export function ProfileNoteControl(): ReactNode {
  const client = useClient();
  const toast = useToast();
  const me = useStitched((state) => state.me);
  const saved = me?.profileNote ?? null;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [optimistic, setOptimistic] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const note = optimistic !== undefined ? optimistic : saved;

  const open = (): void => {
    setDraft(note ?? "");
    setEditing(true);
  };
  const cancel = (): void => {
    if (busy) return;
    setEditing(false);
  };
  const save = async (): Promise<void> => {
    if (busy) return;
    const normalized = normalizeProfileNote(draft);
    if (profileNoteProblem(normalized) !== null) return;
    setBusy(true);
    setOptimistic(normalized);
    setEditing(false);
    try {
      const saveNote = client.setProfileNote;
      if (saveNote === undefined) {
        throw new StitchedError("unknown");
      }
      await saveNote.call(client, normalized);
      setOptimistic(undefined);
    } catch (error) {
      setOptimistic(undefined);
      setEditing(true);
      const code = errorCode(error);
      toast(
        code === "too-long"
          ? "a note can be at most 280 characters, with three line breaks."
          : code === "not-a-stitch"
            ? "this note could not be saved as written. try different words."
            : code === "signed-out"
              ? "sign in to keep your note."
              : "something went wrong. try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  if (me === null) {
    return null;
  }

  if (editing) {
    const normalizedDraft = normalizeProfileNote(draft);
    const graphemes = normalizedDraft === null ? 0 : countGraphemes(normalizedDraft);
    const problem = profileNoteProblem(normalizedDraft);
    const remaining = PROFILE_NOTE_MAX_GRAPHEMES - graphemes;
    const counter =
      problem === "too-many-line-breaks"
        ? "three line breaks at most."
        : problem === "too-long"
          ? `over by ${graphemes - PROFILE_NOTE_MAX_GRAPHEMES} ${graphemes - PROFILE_NOTE_MAX_GRAPHEMES === 1 ? "character" : "characters"}.`
          : `${remaining} characters left.`;
    return (
      <div className="flex max-w-md flex-col gap-3">
        <div className="border-b border-rule-strong pb-2">
          <Textarea
            autosize
            autoFocus
            rows={3}
            value={draft}
            aria-label="your note"
            placeholder="a note for your readers."
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                cancel();
              } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void save();
              }
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={busy || problem !== null}
            onClick={() => void save()}
          >
            save
          </Button>
          <Button type="button" variant="quiet" size="sm" disabled={busy} onClick={cancel}>
            cancel
          </Button>
          {problem !== null || remaining <= 60 ? (
            <Text variant="meta" className={problem !== null ? "text-ink-soft" : "text-ink-faint"}>
              {counter}
            </Text>
          ) : null}
        </div>
      </div>
    );
  }

  if (note === null) {
    return (
      <button
        type="button"
        onClick={open}
        className="inline-flex min-h-11 items-center self-start font-serif text-piece italic text-ink-faint underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink-soft hover:underline"
      >
        a note for your readers.
      </button>
    );
  }

  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
      <Text variant="piece" className="max-w-md whitespace-pre-line italic text-ink-soft">
        {note}
      </Text>
      <Button type="button" variant="quiet" size="sm" className="-ml-3" onClick={open}>
        edit
      </Button>
    </div>
  );
}

function SectionHead({ title, aside }: { title: string; aside?: string }): ReactNode {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <Text as="h2" variant="micro">
        {title}
      </Text>
      {aside !== undefined ? (
        <Text variant="meta" className="text-ink-faint">
          {aside}
        </Text>
      ) : null}
    </div>
  );
}

function EmptyLine({ children }: { children: ReactNode }): ReactNode {
  return (
    <Text variant="meta" className="font-serif italic text-ink-soft">
      {children}
    </Text>
  );
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function threadHeading(thread: Thread): string {
  if (thread.title !== null) {
    return thread.title;
  }
  const opening = thread.stitches[0]?.text.trim() ?? "";
  const { text, hasMore } = truncateWords(opening, 7);
  return hasMore ? `${text}…` : text;
}

/** One quiet list row: the thread's words in serif, its shape in mono meta beneath. */
function ThreadRow({
  href,
  heading,
  meta,
}: {
  href: string;
  heading: string;
  meta: string;
}): ReactNode {
  return (
    <li>
      <Link
        href={href}
        className="group flex min-h-11 flex-col justify-center gap-0.5 rounded-xs py-2.5 outline-offset-2 transition-colors duration-calm ease-ink hover:bg-ink-wash focus-visible:bg-ink-wash"
      >
        <span className="truncate font-serif text-ui text-ink decoration-rule-strong underline-offset-4 group-hover:underline">
          {heading}
        </span>
        <span className="font-mono text-micro text-ink-faint">{meta}</span>
      </Link>
    </li>
  );
}

function namedMeta(card: FeedCard, now: string): string {
  const parts = [card.form, plural(card.stitchCount, "stitch", "stitches")];
  if (card.knottedAt !== null) {
    parts.push("knotted");
  } else {
    parts.push(ago(card.lastStitchAt, now).long);
  }
  return parts.join(" · ");
}

function anonMeta(thread: Thread, now: string): string {
  const last = thread.stitches[thread.stitches.length - 1];
  const parts = [thread.form, plural(thread.stitches.length, "stitch", "stitches")];
  if (thread.knottedAt !== null) {
    parts.push("knotted");
  } else if (last !== undefined) {
    parts.push(ago(last.createdAt, now).long);
  }
  return parts.join(" · ");
}

/* btn-c (GLYPH-LED): /me footers are muted glyph-led actions; the
   empty-record door below is the primary tier (textActionClass). */
const quietLink = textActionMutedClass;

export function MePage(): ReactNode {
  const client = useClient();
  const gate = useSignInGate();
  const toast = useToast();
  const me = useStitched((state) => state.me);
  const ready = useStitched((state) => state.ready);
  const snapshotThreads = useStitched((state) => state.threads);
  const now = useStitched((state) => state.now);
  const [handOpen, setHandOpen] = useState(false);

  const myProfile = useProfilePage(me?.penName ?? "");

  // Per-day private record, refetched when the writing behind it
  // changes (same key as before): spool, keeps and kept days.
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
  const [statsState, setStatsState] = useState<{ key: string; stats: PrivateStats } | null>(null);
  const [statsFailedKey, setStatsFailedKey] = useState<string | null>(null);
  useEffect(() => {
    if (me === null || statsKey === "") {
      return;
    }
    let live = true;
    const key = statsKey;
    const load = client.getPrivateStats;
    (load === undefined
      ? Promise.resolve({ days: [], includesAnonymous: false, keptByReaders: 0 } satisfies PrivateStats)
      : load.call(client))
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
  const stats = statsState !== null && statsState.key === statsKey ? statsState.stats : null;
  const statsFailed = statsFailedKey !== null && statsFailedKey === statsKey;
  const statsByDate = useMemo(
    () => new Map((stats?.days ?? []).map((day) => [day.date, day])),
    [stats],
  );

  // Kept threads, fetched per kept id in keep order. Snapshot-first:
  // keeps already in the store paint at once; the fetch replaces
  // them wholesale, authoritative.
  const keepsKey = me?.keeps.join(",") ?? "";
  const [keptState, setKeptState] = useState<{ key: string; threads: Thread[] } | null>(null);
  useEffect(() => {
    if (me === null) {
      return;
    }
    let live = true;
    const key = keepsKey;
    const ids = keepsKey === "" ? [] : keepsKey.split(",");
    void Promise.all(ids.map((threadId) => client.fetchThread(threadId).catch(() => null))).then(
      (fetched) => {
        if (!live) {
          return;
        }
        const threads = fetched
          .filter((thread): thread is Thread => thread !== null)
          .sort((a, b) =>
            a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt.localeCompare(b.createdAt),
          );
        setKeptState({ key, threads });
      },
    );
    return () => {
      live = false;
    };
  }, [client, me, keepsKey]);
  const snapshotKept = useMemo((): Thread[] => {
    if (me === null) {
      return [];
    }
    const keptIds = new Set(me.keeps);
    return snapshotThreads
      .filter((thread) => keptIds.has(thread.id))
      .sort((a, b) =>
        a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt.localeCompare(b.createdAt),
      );
  }, [me, snapshotThreads]);
  const keptSettled = keptState !== null && keptState.key === keepsKey;
  const keptThreads = keptSettled ? keptState.threads : snapshotKept;

  // Anonymous threads, fetched in parallel with the day record, but
  // only shown once the record says recent auth allows it — without
  // it the section stays the re-auth prompt, never a fabricated list.
  const anonAllowed = stats !== null && stats.includesAnonymous;
  const meId = me?.id ?? null;
  const [anonState, setAnonState] = useState<{ key: string; threads: Thread[] } | null>(null);
  useEffect(() => {
    if (meId === null || client.fetchMyAnonymousThreads === undefined) {
      return;
    }
    let live = true;
    void client
      .fetchMyAnonymousThreads()
      .then((threads) => {
        if (live) {
          setAnonState({ key: meId, threads });
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, meId]);
  const anonSettled =
    client.fetchMyAnonymousThreads === undefined ||
    (anonState !== null && anonState.key === meId);
  const anonymousThreads = anonSettled && anonState !== null ? anonState.threads : [];

  /* Snapshot-first: the known account renders the page at once,
     while each section shows its own blank until its read lands.
     Only with no account known does the shell stand. */
  if (!ready && me === null) {
    return <MeShell />;
  }

  if (me === null) {
    return (
      <div className="flex flex-col gap-12">
        <div className="flex flex-col gap-5">
          <Text as="h1" variant="display">
            your page.
          </Text>
          <Text variant="meta" className="text-ink-soft">
            sign in to see your kept days, your writing, and the threads you keep.
          </Text>
          <div>
            <Button variant="primary" className="min-h-11" onClick={() => void gate.requestSignIn()}>
              sign in
            </Button>
          </div>
        </div>
        <footer className="flex items-center justify-between gap-4 border-t border-rule pt-6">
          <Link href="/settings" className={quietLink}>
            <Glyph name="arrow-right" />
            settings.
          </Link>
          <Text variant="meta" className="text-ink-faint">
            only you see this page.
          </Text>
        </footer>
      </div>
    );
  }

  const today = localDate(now);
  const kept = keptDays(me.keptDates, now);
  const myCards = myProfile.profile?.threads ?? [];
  const fromDate = me.keptDates.length > 0 ? [...me.keptDates].sort()[0] : today;

  // One short line under the name.
  const summary =
    kept.total === 0
      ? "no days kept yet."
      : `${plural(kept.total, "kept day", "kept days")}.`;

  // This-year line under the record. Zero parts hide: a fresh year
  // reads as silence, not a row of zeros.
  const yearPrefix = `${today.slice(0, 4)}-`;
  const yearDays = (stats?.days ?? []).filter((day) => day.date.startsWith(yearPrefix));
  const keptThisYear = me.keptDates.filter((date) => date.startsWith(yearPrefix)).length;
  let yearlyLine: string | null = null;
  if (stats !== null) {
    const yearWords = yearDays.reduce((sum, day) => sum + day.words, 0);
    const yearStitches = yearDays.reduce((sum, day) => sum + day.stitches, 0);
    const yearThreads = yearDays.reduce((sum, day) => sum + day.threadsOpened, 0);
    const parts = [
      yearWords > 0 ? plural(yearWords, "word", "words") : null,
      yearStitches > 0 ? plural(yearStitches, "stitch", "stitches") : null,
      yearThreads > 0 ? plural(yearThreads, "thread opened", "threads opened") : null,
      keptThisYear > 0 ? plural(keptThisYear, "kept day", "kept days") : null,
    ].filter((part): part is string => part !== null);
    if (parts.length > 0) {
      yearlyLine = `this year: ${parts.join(" · ")}.`;
    }
  }

  const namedReady = myProfile.status === "ready";

  return (
    <div className="flex flex-col gap-10">
      {/* Identity, kept bare: the pen name (the hand mark beside
          it, tap to redraw) and one short line. With no mark drawn
          yet, signing the page is the first action offered here —
          the one invitation, at the top. */}
      <header className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <Text as="h1" variant="display">
            {me.penName}
          </Text>
          {me.handMark ? (
            <button
              type="button"
              aria-label="redraw your hand mark"
              onClick={() => setHandOpen(true)}
              className="rounded-xs outline-offset-4 transition-colors duration-calm ease-ink hover:bg-ink-wash focus-visible:bg-ink-wash"
            >
              <HandMarkView mark={me.handMark} penName={me.penName} size="note" />
            </button>
          ) : null}
        </div>
        <ProfileNoteControl />
        {!me.handMark ? (
          <div
            data-testid="hand-mark-invitation"
            className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <Text variant="title">sign your page. draw your hand mark.</Text>
            <Button
              type="button"
              variant="primary"
              glyph="pencil"
              className="min-h-11 shrink-0 self-start sm:self-auto"
              onClick={() => setHandOpen(true)}
            >
              draw it.
            </Button>
          </div>
        ) : null}
        <Text variant="meta" className="text-ink-soft">
          {summary}
        </Text>
        {stats !== null && stats.keptByReaders > 0 ? (
          <Text variant="meta" className="text-ink-faint">
            {`kept by ${plural(stats.keptByReaders, "reader", "readers")}.`}
          </Text>
        ) : null}
        <HandMarkDialog open={handOpen} onOpenChange={setHandOpen} />
      </header>

      {/* The record: month, day line, legend. */}
      <div className="flex flex-col gap-4">
        {kept.total === 0 ? (
          <div className="flex flex-col items-start gap-2">
            <EmptyLine>one stitch today keeps the day.</EmptyLine>
            <Link href="/" className={textActionClass}>
              <Glyph name="plus" />
              start a thread.
            </Link>
          </div>
        ) : null}
        <RecordCalendar
          keptDates={me.keptDates}
          today={today}
          fromDate={fromDate}
          restDaysLeft={kept.freezesLeftThisMonth}
          statsByDate={statsByDate}
        />
        {yearlyLine !== null ? (
          <Text variant="meta" className="mt-2 text-ink-soft">
            {yearlyLine}
          </Text>
        ) : null}
        {statsFailed ? (
          <Text variant="meta" className="text-ink-faint">
            your counts could not load. try again in a moment.
          </Text>
        ) : null}
      </div>

      {/* Your writing: named threads, then anonymous stitches. */}
      <section className="flex flex-col gap-6 border-t border-rule pt-8">
        <SectionHead
          title="your writing."
          aside={
            namedReady && myCards.length > 0
              ? plural(myCards.length, "named thread", "named threads")
              : undefined
          }
        />
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-3">
            <Text variant="micro" className="text-ink-soft">
              named threads.
            </Text>
            {myProfile.status === "loading" ? (
              <SectionBlank />
            ) : namedReady && myCards.length === 0 ? (
              <EmptyLine>
                {anonymousThreads.length > 0
                  ? "no named stitches yet. your anonymous stitches are below."
                  : "you have not written in a thread yet."}
              </EmptyLine>
            ) : (
              <ul className="flex flex-col divide-y divide-rule">
                {myCards.map((card) => (
                  <ThreadRow
                    key={card.id}
                    href={`/t/${card.id}`}
                    heading={card.title ?? card.openingSnippet ?? "untitled thread."}
                    meta={namedMeta(card, now)}
                  />
                ))}
              </ul>
            )}
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between gap-4">
              <Text variant="micro" className="text-ink-soft">
                anonymous stitches.
              </Text>
              <Text variant="meta" className="text-ink-faint">
                only you see these.
              </Text>
            </div>
            {stats !== null && !stats.includesAnonymous ? (
              <div className="flex flex-col items-start gap-2">
                <Text variant="meta" className="text-ink-soft">
                  sign in again to see your anonymous stitches.
                </Text>
                <Button variant="secondary" size="sm" onClick={() => void gate.requestSignIn()}>
                  sign in again
                </Button>
              </div>
            ) : stats === null || (anonAllowed && !anonSettled) ? (
              <SectionBlank />
            ) : anonymousThreads.length === 0 ? (
              <EmptyLine>no anonymous stitches yet.</EmptyLine>
            ) : (
              <ul className="flex flex-col divide-y divide-rule">
                {anonymousThreads.map((thread) => (
                  <ThreadRow
                    key={thread.id}
                    href={`/t/${thread.id}`}
                    heading={threadHeading(thread)}
                    meta={anonMeta(thread, now)}
                  />
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* Kept threads. */}
      <section className="flex flex-col gap-6 border-t border-rule pt-8">
        <SectionHead
          title="kept threads."
          aside={
            keptSettled && keptThreads.length > 0
              ? plural(keptThreads.length, "thread kept", "threads kept")
              : undefined
          }
        />
        {keptSettled && keptThreads.length === 0 ? (
          <EmptyLine>nothing kept yet. tap keep on a thread and it rests here.</EmptyLine>
        ) : !keptSettled && keptThreads.length === 0 ? (
          <SectionBlank />
        ) : (
          <ul className="flex flex-col divide-y divide-rule">
            {keptThreads.map((thread) => (
              <ThreadRow
                key={thread.id}
                href={`/t/${thread.id}`}
                heading={threadHeading(thread)}
                meta={`kept by you · ${anonMeta(thread, now)}`}
              />
            ))}
          </ul>
        )}
      </section>

      {/* Following. */}
      <section className="flex flex-col gap-6 border-t border-rule pt-8">
        <SectionHead
          title="following."
          aside={
            me.following.length > 0
              ? plural(me.following.length, "pen name", "pen names")
              : undefined
          }
        />
        {me.following.length === 0 ? (
          <EmptyLine>no pen names followed yet. follow a writer from their stitches.</EmptyLine>
        ) : (
          <ul className="flex flex-col divide-y divide-rule">
            {me.following.map((penName) => (
              <li key={penName} className="flex items-center justify-between gap-4 py-1">
                <PenNameLink penName={penName} className="font-mono text-ui" />
                <FollowButton penName={penName} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <footer className="flex items-center justify-between gap-4 border-t border-rule pt-6">
        <Link href="/settings" className={quietLink}>
          <Glyph name="arrow-right" />
          settings.
        </Link>
        <Text variant="meta" className="text-ink-faint">
          only you see this page.
        </Text>
      </footer>
    </div>
  );
}
