"use client";

// The sign-in dialog (plan 14b): two modes behind one component.
//  - sim (demo/no-env): the pen-name skeleton login, exactly as
//    before (tests and the demo host drive it).
//  - http: email -> sent -> (03's continue page) -> claim -> done.
//    The claim step carries the required 16+ attestation ("I am 16
//    or older.", literal true in claimPenName), the terms checkbox,
//    the two letters boxes (weekly pre-checked except in the
//    EU/EEA, UK and Switzerland, where it starts unchecked — G1
//    amended 2026-12-12, W13 same day), a timezone select and the
//    read-languages control;
//    availability
//    and claim failures render generic 04 copy with no taken/free
//    oracle. Turnstile renders only when a real site key is set;
//    with no secret configured server-side the token is empty.
// Both modes register a sign-in opener with the gate (E24): the
// write-first gate awaits "claimed" | "abandoned" from it, resolved
// at claim success or on close/abandon/expire.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import {
  useClient,
  useClientMode,
  useSignInGate,
  useSignupCountry,
  useStitched,
} from "@/data/provider";
import { errorCode, type StitchedErrorCode } from "@/data/errors";
import { countGraphemes, normalizePenName, validatePenName } from "@/domain/rules";
import type { SignupLetters } from "@/domain/types";
import {
  ClaimLettersOffer,
  presentedSignupDefault,
} from "@/features/letters";
import {
  Button,
  Checkbox,
  CheckboxIndicator,
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  Input,
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
  inlineLinkClassName,
  useSoundOptional,
  useToast,
} from "@/ui";
import { ReadLanguagesControl } from "./languages";

type Opener = (note?: string) => Promise<"claimed" | "abandoned">;

function validationCopy(raw: string, takenNames?: Iterable<string>): string | null {
  const name = normalizePenName(raw);
  if (name === "") {
    return null;
  }
  const problem = validatePenName(name, takenNames);
  if (problem === null) {
    return null;
  }
  if (problem === "length") {
    return countGraphemes(name) < 3 ? "at least 3 characters." : "at most 20 characters.";
  }
  if (problem === "reserved") {
    return "that name is reserved. try another.";
  }
  if (problem === "profanity") {
    return "that name is not allowed. try another.";
  }
  if (problem === "taken") {
    return "that pen name is taken. try another.";
  }
  return "letters, numbers, space, dot, underscore, or hyphen only.";
}

function serverCopy(code: StitchedErrorCode, raw: string, takenNames?: Iterable<string>): string {
  if (code === "invalid-pen-name") {
    return validationCopy(raw, takenNames) ?? "that pen name does not work. try another.";
  }
  // AI moderation codes (plan 20) never arise from sign-in; generic copy.
  if (code === "not-a-stitch" || code === "second-read") {
    return "something went wrong. try again.";
  }
  if (code === "not-allowed") {
    return "you are already signed in.";
  }
  if (code === "rate-limited") {
    return "too many tries. wait a moment and try again.";
  }
  if (code === "offline") {
    return "you appear to be offline.";
  }
  return "something went wrong. try again.";
}

/**
 * Opener registration shared by both modes: the dialog can be opened
 * by its controlled props (header button) or forced open by the
 * write-first gate's requestSignIn; a gate-opened dialog resolves
 * its promise at claim success or abandonment.
 */
function useSignInOpener(
  props: { open: boolean; onOpenChange: (open: boolean) => void },
  onClose: () => void,
) {
  const gate = useSignInGate();
  const [forcedOpen, setForcedOpen] = useState(false);
  /* Why the gate asked (U7): a held daily-line publish names its
     consequence in the dialog before the tap resolves. */
  const [gateNote, setGateNote] = useState<string | null>(null);
  const pendingRef = useRef<((outcome: "claimed" | "abandoned") => void) | null>(null);
  const open = props.open || forcedOpen;

  const resolvePending = useCallback((outcome: "claimed" | "abandoned") => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    pending?.(outcome);
  }, []);

  useEffect(() => {
    const opener: Opener = (note) =>
      new Promise<"claimed" | "abandoned">((resolve) => {
        pendingRef.current = resolve;
        setGateNote(note ?? null);
        setForcedOpen(true);
      });
    gate.registerSignInOpener(opener);
    return () => {
      gate.registerSignInOpener(null);
      pendingRef.current = null;
    };
  }, [gate]);

  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (!next) {
        setForcedOpen(false);
        resolvePending("abandoned");
        onClose();
      }
      props.onOpenChange(next);
    },
    [props, resolvePending, onClose],
  );

  const closeClaimed = useCallback(() => {
    resolvePending("claimed");
    setForcedOpen(false);
    onClose();
    props.onOpenChange(false);
  }, [props, resolvePending, onClose]);

  return { open, handleOpenChange, closeClaimed, resolvePending, gateNote };
}

// ---------------------------------------------------------------------------
// Sim mode: the skeleton pen-name login (demo builds only, F2).

function SimSignInDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }): ReactNode {
  const client = useClient();
  const toast = useToast();
  const sound = useSoundOptional();
  const inputId = useId();
  const errorId = `${inputId}-error`;
  // W13 opening state: the server country when a header arrived,
  // else the browser timezone (the usual sim/local path).
  const signupCountry = useSignupCountry();
  const [presentedLetters] = useState<SignupLetters>(
    () => presentedSignupDefault(signupCountry, browserTimezone()).letters,
  );
  const [name, setName] = useState("");
  const [letters, setLetters] = useState<SignupLetters>({ ...presentedLetters });
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [failed, setFailed] = useState<StitchedErrorCode | null>(null);
  const threads = useStitched((state) => state.threads);
  const following = useStitched((state) => state.me?.following);

  const resetForm = useCallback(() => {
    setName("");
    setLetters({ ...presentedLetters });
    setTouched(false);
    setAttempted(false);
    setFailed(null);
  }, [presentedLetters]);
  const { open, handleOpenChange, closeClaimed, gateNote } = useSignInOpener(props, resetForm);

  // Pen names already in use, by skeleton in the validator: every named hand
  // in the threads, plus names I follow. The client backstops names this
  // snapshot cannot see (its saved-identity registry) and says so in words.
  const takenNames = useMemo(() => {
    const taken = new Set<string>();
    for (const thread of threads) {
      for (const stitch of thread.stitches) {
        if (stitch.signature === "named" && stitch.penName !== null) {
          taken.add(stitch.penName);
        }
      }
    }
    for (const penName of following ?? []) {
      taken.add(penName);
    }
    return taken;
  }, [threads, following]);

  const trimmed = normalizePenName(name);
  const validation = validationCopy(name, takenNames);
  const canSubmit = !busy && validatePenName(trimmed, takenNames) === null;
  const shownError =
    (touched || attempted) && validation !== null
      ? validation
      : failed !== null
        ? serverCopy(failed, name, takenNames)
        : null;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) {
      setAttempted(true);
      return;
    }
    setBusy(true);
    setFailed(null);
    void client
      .signIn({ penName: trimmed, letters })
      .then(() => {
        sound?.play("signin");
        closeClaimed();
        toast(`welcome, ${trimmed}.`);
      })
      .catch((error: unknown) => {
        /* The field error explains the failure on screen, so no error sound. */
        setFailed(errorCode(error));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const form = (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <Field invalid={shownError !== null ? true : undefined}>
        <FieldLabel htmlFor={inputId}>pen name</FieldLabel>
        <Input
          id={inputId}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setFailed(null);
          }}
          onBlur={() => setTouched(true)}
          placeholder="moth light"
          className="placeholder:italic"
          autoComplete="off"
          aria-invalid={shownError !== null || undefined}
          aria-describedby={shownError !== null ? errorId : undefined}
        />
        {shownError !== null ? (
          <FieldError id={errorId} match>
            {shownError}
          </FieldError>
        ) : null}
        <FieldDescription>
          3 to 20 characters. this is how named stitches are signed. you can always write anonymously.
        </FieldDescription>
      </Field>
      <ClaimLettersOffer value={letters} onChange={setLetters} />
      <div className="flex items-center justify-end gap-2">
        <ResponsiveDialogClose variant="muted" glyph="x">cancel</ResponsiveDialogClose>
        <Button
          type="submit"
          variant="primary"
          glyph="arrow-right"
          className="data-disabled:border-rule-strong"
          disabled={!canSubmit}
        >
          sign in
        </Button>
      </div>
    </form>
  );

  return (
    <ResponsiveDialog open={open} onOpenChange={handleOpenChange}>
      <ResponsiveDialogContent>
        <ResponsiveDialogTitle>choose a pen name</ResponsiveDialogTitle>
        {gateNote !== null ? <p className="font-mono text-ui text-ink-soft">{gateNote}</p> : null}
        {form}
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

// ---------------------------------------------------------------------------
// HTTP mode: magic link -> claim.

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
const TURNSTILE_ENABLED =
  TURNSTILE_SITE_KEY !== "" && !TURNSTILE_SITE_KEY.startsWith("replace-with");

type TurnstileApi = {
  render: (
    el: HTMLElement,
    opts: { sitekey: string; callback: (token: string) => void; "expired-callback"?: () => void },
  ) => string | undefined;
  remove?: (widgetId: string | undefined) => void;
};

let turnstileScriptPromise: Promise<void> | null = null;

/** Load the Turnstile script once per page (never per mount). */
function loadTurnstileScript(): Promise<void> {
  turnstileScriptPromise ??= new Promise<void>((resolve) => {
    const win = window as unknown as { turnstile?: TurnstileApi };
    if (win.turnstile) {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => resolve();
    document.head.appendChild(script);
  });
  return turnstileScriptPromise;
}

export function TurnstileWidget({ onToken }: { onToken: (token: string) => void }): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!TURNSTILE_ENABLED || ref.current === null) {
      return;
    }
    const el = ref.current;
    let widgetId: string | undefined;
    let live = true;
    const renderWidget = () => {
      if (!live) {
        return;
      }
      const api = (window as unknown as { turnstile?: TurnstileApi }).turnstile;
      if (api === undefined || el.dataset.turnstileRendered === "1") {
        return;
      }
      el.dataset.turnstileRendered = "1";
      widgetId = api.render(el, {
        sitekey: TURNSTILE_SITE_KEY,
        callback: (token) => onToken(token),
        "expired-callback": () => onToken(""),
      });
    };
    void loadTurnstileScript().then(renderWidget);
    return () => {
      live = false;
      const api = (window as unknown as { turnstile?: TurnstileApi }).turnstile;
      try {
        api?.remove?.(widgetId);
      } catch {
        /* the container is gone with the step anyway */
      }
      delete el.dataset.turnstileRendered;
    };
  }, [onToken]);
  if (!TURNSTILE_ENABLED) {
    return null;
  }
  return <div ref={ref} />;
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

function httpClaimCopy(code: StitchedErrorCode): string {
  if (code === "not-a-stitch" || code === "second-read") {
    return "something went wrong. try again.";
  }
  if (code === "invalid-pen-name") {
    return "that pen name does not work. try another.";
  }
  if (code === "rate-limited") {
    return "too many tries. wait a moment and try again.";
  }
  if (code === "offline") {
    return "you appear to be offline.";
  }
  if (code === "signed-out") {
    return "this link has expired. sign in again to get a fresh one.";
  }
  return "something went wrong. try again.";
}

type HttpStep = "email" | "sent" | "claim";

function HttpSignInDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }): ReactNode {
  const client = useClient();
  const toast = useToast();
  const sound = useSoundOptional();
  const emailId = useId();
  const nameId = useId();
  const emailErrorId = `${emailId}-error`;
  const nameErrorId = `${nameId}-error`;

  const [step, setStep] = useState<HttpStep>("email");
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [nameAttempted, setNameAttempted] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [timezone, setTimezone] = useState(browserTimezone);
  const [readLanguages, setReadLanguages] = useState<string[]>([]);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [ageAttested, setAgeAttested] = useState(false);
  // W13 opening state, decided once at mount: the server country
  // header when present, else the browser timezone. The region
  // verdict rides the claim so the ledger can stamp how the
  // weekly default was presented.
  const signupCountry = useSignupCountry();
  const [presentedRegion] = useState(() =>
    presentedSignupDefault(signupCountry, browserTimezone()),
  );
  const [letters, setLetters] = useState<SignupLetters>({ ...presentedRegion.letters });
  const [busy, setBusy] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const timezones = useMemo(() => timezoneOptions(), []);

  const resetForm = useCallback(() => {
    setStep("email");
    setEmailError(null);
    setName("");
    setNameTouched(false);
    setNameAttempted(false);
    setClaimError(null);
    setAcceptTerms(false);
    setAgeAttested(false);
    setLetters({ ...presentedRegion.letters });
    setBusy(false);
  }, [presentedRegion]);
  const { open, handleOpenChange, closeClaimed, gateNote } = useSignInOpener(props, resetForm);

  // Claim-step entry is explicit (the email step's "i already have a
  // link" and the sent step's "i have continued"): an availability
  // probe on open was tried and removed — Turnstile tokens are
  // single-use and verification fails closed, so probing burned the
  // very token the send step then needed. A claim submit without a
  // live session answers signed-out below and routes back here with
  // the expired-link copy instead.

  const trimmedName = normalizePenName(name);
  const nameValidation = validationCopy(name);
  const shownNameError =
    (nameTouched || nameAttempted) && nameValidation !== null
      ? nameValidation
      : claimError;
  const canClaim =
    !busy &&
    validatePenName(trimmedName) === null &&
    acceptTerms &&
    ageAttested;

  const submitEmail = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || email.trim() === "") {
      return;
    }
    setBusy(true);
    setEmailError(null);
    void client
      .requestMagicLink({ email: email.trim(), turnstileToken })
      .then(() => {
        setTurnstileToken("");
        setStep("sent");
      })
      .catch((error: unknown) => {
        setEmailError(httpClaimCopy(errorCode(error)));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const submitClaim = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canClaim) {
      setNameAttempted(true);
      return;
    }
    setBusy(true);
    setClaimError(null);
    void client
      .claimPenName({
        penName: trimmedName,
        timezone,
        readLanguages,
        acceptTerms: true,
        ageAttestation: true,
        turnstileToken,
        // The letters boxes ride the claim itself: the server
        // records them through the consent ledger as source
        // "signup" (neither ticked records nothing), and letters
        // never block the claim. The region verdict (W13) rides
        // along so the grant row stamps how the weekly default
        // was presented; the server's own country header, when
        // it resolves, is authoritative over this copy.
        letters,
        region: {
          defaultChecked: presentedRegion.defaultChecked,
          regionBasis: presentedRegion.regionBasis,
        },
      })
      .then(() => {
        // No success sound unless sound is on (D-18): the provider
        // gates play() on the setting, so off stays silent.
        sound?.play("signin");
        closeClaimed();
        toast(`welcome, ${trimmedName}.`);
      })
      .catch((error: unknown) => {
        const code = errorCode(error);
        if (code === "signed-out") {
          setStep("email");
          setEmailError(httpClaimCopy(code));
          return;
        }
        setClaimError(httpClaimCopy(code));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const title = step === "claim" ? "choose a pen name" : "sign in";

  const emailStep = (
    <form onSubmit={submitEmail} className="flex flex-col gap-4">
      <Field invalid={emailError !== null ? true : undefined}>
        <FieldLabel htmlFor={emailId}>email</FieldLabel>
        <Input
          id={emailId}
          type="email"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            setEmailError(null);
          }}
          placeholder="you@example.com"
          autoComplete="email"
          aria-invalid={emailError !== null || undefined}
          aria-describedby={emailError !== null ? emailErrorId : undefined}
        />
        {emailError !== null ? (
          <FieldError id={emailErrorId} match>
            {emailError}
          </FieldError>
        ) : null}
        <FieldDescription>
          we will send a sign-in link. no password, ever. links last five minutes. the{" "}
          <Link href="/sign-in" className={inlineLinkClassName()}>
            sign-in page
          </Link>{" "}
          does the same.
        </FieldDescription>
      </Field>
      <TurnstileWidget onToken={setTurnstileToken} />
      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          variant="muted"
          glyph="arrow-right"
          onClick={() => setStep("claim")}
        >
          i already have a link
        </Button>
        <div className="flex items-center gap-2">
          <ResponsiveDialogClose variant="muted" glyph="x">cancel</ResponsiveDialogClose>
          <Button type="submit" variant="primary" glyph="arrow-right" className="data-disabled:border-rule-strong" disabled={busy || email.trim() === ""}>
            send a sign-in link
          </Button>
        </div>
      </div>
    </form>
  );

  const sentStep = (
    <div className="flex flex-col gap-4">
      <p className="font-mono text-ui text-ink-soft">
        check your email. that link lasts five minutes. after it signs you in, reopen this
        dialog to claim your pen name.
      </p>
      <div className="flex items-center justify-between gap-2">
        <Button type="button" variant="muted" glyph="arrow-right" onClick={() => setStep("claim")}>
          i have continued
        </Button>
        <div className="flex items-center gap-2">
          <Button type="button" variant="muted" glyph="arrow-right" onClick={() => setStep("email")}>
            send another
          </Button>
          <ResponsiveDialogClose variant="muted" glyph="x">cancel</ResponsiveDialogClose>
        </div>
      </div>
    </div>
  );

  const claimStep = (
    <form onSubmit={submitClaim} className="flex flex-col gap-4">
      <Field invalid={shownNameError !== null ? true : undefined}>
        <FieldLabel htmlFor={nameId}>pen name</FieldLabel>
        <Input
          id={nameId}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setClaimError(null);
          }}
          onBlur={() => setNameTouched(true)}
          placeholder="moth light"
          className="placeholder:italic"
          autoComplete="off"
          aria-invalid={shownNameError !== null || undefined}
          aria-describedby={shownNameError !== null ? nameErrorId : undefined}
        />
        {shownNameError !== null ? (
          <FieldError id={nameErrorId} match>
            {shownNameError}
          </FieldError>
        ) : null}
        <FieldDescription>
          3 to 20 characters. this is how named stitches are signed. you can always write anonymously.
        </FieldDescription>
      </Field>

      <Field>
        <FieldLabel>timezone</FieldLabel>
        <Select value={timezone} onValueChange={(next) => setTimezone(next ?? timezone)}>
          <SelectTrigger>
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
        <FieldDescription>your spool day follows this timezone.</FieldDescription>
      </Field>

      <div className="flex flex-col gap-1">
        <span className="font-mono text-meta text-ink-soft">languages i read</span>
        <ReadLanguagesControl value={readLanguages} onChange={setReadLanguages} />
      </div>

      <ClaimLettersOffer value={letters} onChange={setLetters} />

      <TurnstileWidget onToken={setTurnstileToken} />

      <label className="flex min-h-11 cursor-pointer items-center gap-3 font-mono text-ui text-ink-soft">
        <Checkbox checked={acceptTerms} onCheckedChange={(next) => setAcceptTerms(next === true)} aria-label="accept the terms">
          <CheckboxIndicator />
        </Checkbox>
        <span>
          i accept the{" "}
          <a
            href="/terms"
            onClick={(event) => event.stopPropagation()}
            className={inlineLinkClassName()}
          >
            terms
          </a>
          .
        </span>
      </label>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 font-mono text-ui text-ink-soft">
        <Checkbox checked={ageAttested} onCheckedChange={(next) => setAgeAttested(next === true)} aria-label="I am 16 or older.">
          <CheckboxIndicator />
        </Checkbox>
        I am 16 or older.
      </label>
      <p className="font-mono text-meta text-ink-faint">writers here are 16 or older.</p>

      <div className="flex items-center justify-end gap-2">
        <ResponsiveDialogClose variant="muted" glyph="x">cancel</ResponsiveDialogClose>
        <Button type="submit" variant="primary" glyph="arrow-right" className="data-disabled:border-rule-strong" disabled={!canClaim}>
          claim your pen name
        </Button>
      </div>
    </form>
  );

  return (
    <ResponsiveDialog open={open} onOpenChange={handleOpenChange}>
      <ResponsiveDialogContent>
        <ResponsiveDialogTitle>{title}</ResponsiveDialogTitle>
        {gateNote !== null ? <p className="font-mono text-ui text-ink-soft">{gateNote}</p> : null}
        {step === "email" ? emailStep : step === "sent" ? sentStep : claimStep}
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

/** Opens a sign-in dialog when a signed-out user tries to write. Controlled. */
export function SignInDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }): ReactNode {
  const mode = useClientMode();
  return mode === "http" ? <HttpSignInDialog {...props} /> : <SimSignInDialog {...props} />;
}
