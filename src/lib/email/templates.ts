import type { LifecycleStream } from "@/domain/types";
import { truncateToMinute } from "@/lib/time";

// Email templates (plan 12). Quiet voice per DESIGN copy rules: lowercase,
// terminal period, no exclamation marks. No template ever carries stitch
// text, thread titles, actor names, writer ids, reasons, or credential
// data — only the event, its time, and (magic link) the continue URL.

export const MAGIC_LINK_TEMPLATE_KEY = "magic-link";
export const OWNER_REVEAL_ALERT_TEMPLATE_KEY = "owner-reveal-alert";
export const PASSKEY_ADDED_TEMPLATE_KEY = "passkey-added";
export const PASSKEY_REMOVED_TEMPLATE_KEY = "passkey-removed";
export const MODERATION_BUDGET_ALERT_TEMPLATE_KEY = "moderation-budget-alert";

export type RenderedEmail = {
  subject: string;
  text: string;
  html: string;
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function minuteIso(at: Date): string {
  return truncateToMinute(at).toISOString();
}

export function renderMagicLink(input: { url: string }): RenderedEmail {
  const { url } = input;
  const href = escapeHtml(url);
  const text = [
    "use this link to sign in to stitched thoughts.",
    "",
    url,
    "",
    "this link works for 5 minutes, once.",
    "if you did not ask for this link, you can ignore this email.",
    "",
  ].join("\n");
  const html = [
    "<p>use this link to sign in to stitched thoughts.</p>",
    `<p><a href="${href}">continue to stitched thoughts</a></p>`,
    "<p>this link works for 5 minutes, once.</p>",
    "<p>if you did not ask for this link, you can ignore this email.</p>",
  ].join("\n");
  return { subject: "your link to stitched thoughts.", text, html };
}

export function renderOwnerRevealAlert(input: {
  stitchId: string;
  moderatorId: string;
  at: Date;
}): RenderedEmail {
  const time = minuteIso(input.at);
  const text = [
    "a moderator reveal was completed.",
    "",
    `stitch: ${input.stitchId}`,
    `moderator: ${input.moderatorId}`,
    `time: ${time}`,
    "",
  ].join("\n");
  const html = [
    "<p>a moderator reveal was completed.</p>",
    `<p>stitch: ${escapeHtml(input.stitchId)}</p>`,
    `<p>moderator: ${escapeHtml(input.moderatorId)}</p>`,
    `<p>time: ${time}</p>`,
  ].join("\n");
  return { subject: "a reveal just happened.", text, html };
}

export function renderPasskeyNotice(input: {
  kind: "added" | "removed";
  at: Date;
}): RenderedEmail {
  const time = minuteIso(input.at);
  const event =
    input.kind === "added"
      ? "a passkey was added to your account."
      : "a passkey was removed from your account.";
  const text = [
    event,
    "",
    `time: ${time}`,
    "if this was not you, sign in and remove your passkeys.",
    "",
  ].join("\n");
  const html = [
    `<p>${event}</p>`,
    `<p>time: ${time}</p>`,
    "<p>if this was not you, sign in and remove your passkeys.</p>",
  ].join("\n");
  return {
    subject:
      input.kind === "added"
        ? "a passkey was added."
        : "a passkey was removed.",
    text,
    html,
  };
}

export type ModerationBudgetAlertKind = "alarm" | "hard-stop" | "holds-tripwire";

/**
 * Founder budget alarm (plan 20, M6). Counts and percentages only:
 * no stitch text, no writer data, no model verdict content ever
 * reaches this template.
 */
export function renderModerationBudgetAlert(input: {
  kind: ModerationBudgetAlertKind;
  spendUsd: number;
  budgetUsd: number | null;
  month: string;
  at: Date;
}): RenderedEmail {
  const time = minuteIso(input.at);
  const spend = input.spendUsd.toFixed(2);
  const budget =
    input.budgetUsd === null ? "not set" : `$${input.budgetUsd.toFixed(2)}`;
  const headline =
    input.kind === "alarm"
      ? "moderation spend is past 80 percent of the monthly budget."
      : input.kind === "hard-stop"
        ? "moderation spend reached the monthly budget. routine tier-2 reviews are paused; legal-floor reads continue."
        : "the tier-1 holds rate is above 10 percent this hour. check the prompt and the model before it costs more.";
  const text = [
    headline,
    "",
    `month: ${input.month}`,
    `estimated spend: $${spend}`,
    `monthly budget: ${budget}`,
    `time: ${time}`,
    "",
  ].join("\n");
  const html = [
    `<p>${escapeHtml(headline)}</p>`,
    `<p>month: ${escapeHtml(input.month)}</p>`,
    `<p>estimated spend: $${escapeHtml(spend)}</p>`,
    `<p>monthly budget: ${escapeHtml(budget)}</p>`,
    `<p>time: ${time}</p>`,
  ].join("\n");
  return { subject: "moderation spend alert.", text, html };
}

// ---------------------------------------------------------------------------
// Lifecycle catalogue (plan 21 WP-B, D-54). Text-free at launch: the one
// quotable text anywhere below is the daily line head, and only inside
// the line letter's body — never its subject or preview. Digest lines
// carry a thread id and a kind only, so no stitch lead, thread title,
// actor name, tally, or kept-days count can reach a rendered letter by
// construction. Every letter ends with the footer (postal address,
// preference link, one-click unsubscribe link); the mailer refuses to
// send when those parts are missing rather than substituting defaults.
// ES/JA copy is draft until native sign-off (G5) and the mailer locale
// gate keeps it from sending before then.
// ---------------------------------------------------------------------------

export const LINE_LETTER_TEMPLATE_KEY = "line-letter";
export const THREAD_DIGEST_TEMPLATE_KEY = "thread-digest";
export const INVITE_PROMPT_TEMPLATE_KEY = "invite-prompt";
export const ONBOARDING_DOOR_TEMPLATE_KEY = "onboarding-door";
export const ONBOARDING_READ_TEMPLATE_KEY = "onboarding-read";
export const RETURN_TOUCH_TEMPLATE_KEY = "return-touch";
export const BOUND_MONTH_TEMPLATE_KEY = "bound-month";
export const PRODUCT_NOTE_TEMPLATE_KEY = "product-note";

export type LifecycleTemplateBase =
  | typeof LINE_LETTER_TEMPLATE_KEY
  | typeof THREAD_DIGEST_TEMPLATE_KEY
  | typeof INVITE_PROMPT_TEMPLATE_KEY
  | typeof ONBOARDING_DOOR_TEMPLATE_KEY
  | typeof ONBOARDING_READ_TEMPLATE_KEY
  | typeof RETURN_TOUCH_TEMPLATE_KEY
  | typeof BOUND_MONTH_TEMPLATE_KEY
  | typeof PRODUCT_NOTE_TEMPLATE_KEY;

/** Full catalogue key: a base key, optionally with an `-es`/`-ja` suffix (G5). */
export type LifecycleTemplateKey =
  | LifecycleTemplateBase
  | `${LifecycleTemplateBase}-es`
  | `${LifecycleTemplateBase}-ja`;

export const LIFECYCLE_TEMPLATE_BASES: readonly LifecycleTemplateBase[] = [
  LINE_LETTER_TEMPLATE_KEY,
  THREAD_DIGEST_TEMPLATE_KEY,
  INVITE_PROMPT_TEMPLATE_KEY,
  ONBOARDING_DOOR_TEMPLATE_KEY,
  ONBOARDING_READ_TEMPLATE_KEY,
  RETURN_TOUCH_TEMPLATE_KEY,
  BOUND_MONTH_TEMPLATE_KEY,
  PRODUCT_NOTE_TEMPLATE_KEY,
];

export const LIFECYCLE_TEMPLATE_KEYS: readonly LifecycleTemplateKey[] =
  LIFECYCLE_TEMPLATE_BASES.flatMap((base) => [
    base,
    `${base}-es` as LifecycleTemplateKey,
    `${base}-ja` as LifecycleTemplateKey,
  ]);

/** Frozen stream map (plan 21 §Template keys): onboarding rides `line`,
 * return touches ride `digest`. */
export const LIFECYCLE_TEMPLATE_STREAMS: Record<
  LifecycleTemplateBase,
  LifecycleStream
> = {
  "line-letter": "line",
  "thread-digest": "digest",
  "invite-prompt": "invites",
  "onboarding-door": "line",
  "onboarding-read": "line",
  "return-touch": "digest",
  "bound-month": "bound-month",
  "product-note": "product-notes",
};

export function isLifecycleTemplateKey(
  value: string,
): value is LifecycleTemplateKey {
  return (LIFECYCLE_TEMPLATE_KEYS as readonly string[]).includes(value);
}

/** Base key of a catalogue key, or null when the key is not in the catalogue. */
export function lifecycleBaseOf(
  templateKey: string,
): LifecycleTemplateBase | null {
  for (const base of LIFECYCLE_TEMPLATE_BASES) {
    if (templateKey === base || templateKey === `${base}-es` || templateKey === `${base}-ja`) {
      return base;
    }
  }
  return null;
}

/** Locale a catalogue key renders in: the suffix, or English for bare keys. */
export function lifecycleLocaleOf(templateKey: string): string {
  if (templateKey.endsWith("-es")) return "es";
  if (templateKey.endsWith("-ja")) return "ja";
  return "en";
}

/** The stream a catalogue key belongs to, or null for unknown keys. */
export function lifecycleStreamOf(templateKey: string): LifecycleStream | null {
  const base = lifecycleBaseOf(templateKey);
  return base ? LIFECYCLE_TEMPLATE_STREAMS[base] : null;
}

export type LifecycleRenderedEmail = RenderedEmail & { preview: string };

/** Footer parts every lifecycle letter must carry (plan 21 §Privacy). */
export type LifecycleFooter = {
  /** Sender name line, e.g. "stitched thoughts letters." */
  senderLine: string;
  /** Postal (or agent) address from LIFECYCLE_POSTAL_ADDRESS. Required. */
  postalAddress: string;
  /** One-click unsubscribe URL (WP-F endpoint, token in the query). Required. */
  unsubscribeUrl: string;
  /** Preference centre URL (`/me`). Required. */
  preferencesUrl: string;
};

type LifecycleCopy = {
  lineSubject: string;
  linePreview: string;
  lineLabel: string;
  lineContinue: string;
  lineGlossLabel: string;
  doorsIntro: string;
  doorRead: string;
  digestSubject: string;
  digestMoved: string;
  digestKnotted: string;
  digestRead: string;
  inviteSubject: string;
  inviteNamed: (name: string) => string;
  inviteUnnamed: string;
  onboardingDoorSubject: string;
  onboardingDoorBody: string;
  onboardingReadSubject: string;
  onboardingReadBody: string;
  returnSubject: string;
  returnDay14: string;
  returnDay30: string;
  returnRead: string;
  boundSubject: string;
  boundBody: string;
  boundOpen: string;
  productSubject: string;
  footerPreferences: string;
  footerUnsubscribe: string;
};

const COPY_EN: LifecycleCopy = {
  lineSubject: "today's line.",
  linePreview: "today's line, in english.",
  lineLabel: "today's line.",
  lineContinue: "continue it.",
  lineGlossLabel: "a word on it.",
  doorsIntro: "still open.",
  doorRead: "read it.",
  digestSubject: "a thread you are in moved.",
  digestMoved: "a thread you are in moved since you left it.",
  digestKnotted: "a thread you are in was knotted. read it whole, or keep it aside.",
  digestRead: "read it.",
  inviteSubject: "you were invited to add a stitch.",
  inviteNamed: (name) => `${name} invited you to add a stitch.`,
  inviteUnnamed: "someone invited you to add a stitch.",
  onboardingDoorSubject: "today's line is still there.",
  onboardingDoorBody: "today's line is still there. continue it, or don't. short is fine.",
  onboardingReadSubject: "there is time to read first.",
  onboardingReadBody: "there is time to read first. the line keeps coming, and so does the shelf.",
  returnSubject: "a thread you are in has moved.",
  returnDay14: "a thread you are in has moved since you last read. no words are owed.",
  returnDay30:
    "a thread you are in has moved since you last read. if letters are too much, weekly is quieter. you can change that on your page.",
  returnRead: "read it.",
  boundSubject: "your month, bound.",
  boundBody: "your month, bound. only you can open it.",
  boundOpen: "open it on your page.",
  productSubject: "a note on changes here.",
  footerPreferences: "your letter preferences",
  footerUnsubscribe: "unsubscribe from these letters",
};

/** Frozen EN subjects by template base (plan 21 catalogue); the sim
 * outbox reads its subjects from here so the demo never drifts (seam). */
export const LIFECYCLE_TEMPLATE_SUBJECTS_EN: Record<
  LifecycleTemplateBase,
  string
> = {
  "line-letter": COPY_EN.lineSubject,
  "thread-digest": COPY_EN.digestSubject,
  "invite-prompt": COPY_EN.inviteSubject,
  "onboarding-door": COPY_EN.onboardingDoorSubject,
  "onboarding-read": COPY_EN.onboardingReadSubject,
  "return-touch": COPY_EN.returnSubject,
  "bound-month": COPY_EN.boundSubject,
  "product-note": COPY_EN.productSubject,
};

// Draft ES/JA copy: exists so the catalogue is complete (G5); native
// sign-off is required before LIFECYCLE_LOCALES may include them.
const COPY_ES: LifecycleCopy = {
  lineSubject: "la línea de hoy.",
  linePreview: "la línea de hoy, en español.",
  lineLabel: "la línea de hoy.",
  lineContinue: "contínuala.",
  lineGlossLabel: "una palabra sobre ella.",
  doorsIntro: "aún abiertos.",
  doorRead: "léelo.",
  digestSubject: "un hilo en el que estás se movió.",
  digestMoved: "un hilo en el que estás se movió desde la última vez.",
  digestKnotted: "un hilo en el que estás se anudó. léelo entero, o déjalo a un lado.",
  digestRead: "léelo.",
  inviteSubject: "te invitaron a añadir una puntada.",
  inviteNamed: (name) => `${name} te invitó a añadir una puntada.`,
  inviteUnnamed: "alguien te invitó a añadir una puntada.",
  onboardingDoorSubject: "la línea de hoy sigue ahí.",
  onboardingDoorBody: "la línea de hoy sigue ahí. continúala, o no. lo breve basta.",
  onboardingReadSubject: "aún hay tiempo para leer primero.",
  onboardingReadBody:
    "aún hay tiempo para leer primero. la línea sigue llegando, y el estante también.",
  returnSubject: "un hilo en el que estás se ha movido.",
  returnDay14: "un hilo en el que estás se ha movido desde la última lectura. no debes palabras.",
  returnDay30:
    "un hilo en el que estás se ha movido desde la última lectura. si las cartas son demasiado, lo semanal es más tranquilo. puedes cambiarlo en tu página.",
  returnRead: "léelo.",
  boundSubject: "tu mes, encuadernado.",
  boundBody: "tu mes, encuadernado. solo tú puedes abrirlo.",
  boundOpen: "ábrelo en tu página.",
  productSubject: "una nota sobre los cambios aquí.",
  footerPreferences: "tus preferencias de cartas",
  footerUnsubscribe: "bajarte de estas cartas",
};

const COPY_JA: LifecycleCopy = {
  lineSubject: "今日のライン。",
  linePreview: "今日のライン（日本語）。",
  lineLabel: "今日のライン。",
  lineContinue: "続ける。",
  lineGlossLabel: "ひとこと。",
  doorsIntro: "まだ開かれています。",
  doorRead: "読む。",
  digestSubject: "参加しているスレッドが動きました。",
  digestMoved: "離れている間に、参加しているスレッドが動きました。",
  digestKnotted: "参加しているスレッドが結ばれました。全部読むか、横に置いてください。",
  digestRead: "読む。",
  inviteSubject: "一針加えるよう招待されました。",
  inviteNamed: (name) => `${name}さんが一針加えるよう招待しました。`,
  inviteUnnamed: "誰かが一針加えるよう招待しました。",
  onboardingDoorSubject: "今日のラインはまだそこにあります。",
  onboardingDoorBody: "今日のラインはまだそこにあります。続けるもよし、続けないもよし。短くてよいです。",
  onboardingReadSubject: "まず読む時間はまだあります。",
  onboardingReadBody: "まず読む時間はまだあります。ラインは届き続け、棚もそこにあります。",
  returnSubject: "参加しているスレッドが動いています。",
  returnDay14: "最後に読んでから、参加しているスレッドが動きました。言葉は求められていません。",
  returnDay30:
    "最後に読んでから、参加しているスレッドが動きました。手紙が多ければ、週一回が静かです。ページで変更できます。",
  returnRead: "読む。",
  boundSubject: "あなたの月、綴じられました。",
  boundBody: "あなたの月、綴じられました。開けるのはあなただけです。",
  boundOpen: "ページで開く。",
  productSubject: "変更についての連絡です。",
  footerPreferences: "手紙の設定",
  footerUnsubscribe: "これらの手紙の配信を停止",
};

function copyFor(locale: string | undefined): LifecycleCopy {
  const primary = (locale ?? "en").trim().toLowerCase().split("-")[0];
  if (primary === "es") return COPY_ES;
  if (primary === "ja") return COPY_JA;
  return COPY_EN;
}

function requireFooter(footer: LifecycleFooter): void {
  const fields: [string, string][] = [
    ["senderLine", footer.senderLine],
    ["postalAddress", footer.postalAddress],
    ["unsubscribeUrl", footer.unsubscribeUrl],
    ["preferencesUrl", footer.preferencesUrl],
  ];
  for (const [name, value] of fields) {
    if (!value || value.trim() === "") {
      throw new Error(`lifecycle footer is missing ${name}.`);
    }
  }
  for (const url of [footer.unsubscribeUrl, footer.preferencesUrl]) {
    if (!/^https?:\/\//.test(url)) {
      throw new Error("lifecycle footer url must be http(s).");
    }
  }
}

function requireBaseUrl(baseUrl: string): string {
  const trimmed = (baseUrl ?? "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\//.test(trimmed)) {
    throw new Error("lifecycle base url must be http(s).");
  }
  return trimmed;
}

function requireText(value: string, name: string, max: number): string {
  const trimmed = (value ?? "").trim();
  if (trimmed === "") {
    throw new Error(`lifecycle ${name} is required.`);
  }
  if (trimmed.length > max) {
    throw new Error(`lifecycle ${name} is too long.`);
  }
  return trimmed;
}

function lineUrl(baseUrl: string, dailyLineId: string): string {
  return `${baseUrl}/?dailyLineId=${encodeURIComponent(dailyLineId)}`;
}

function threadUrl(baseUrl: string, threadId: string): string {
  return `${baseUrl}/t/${encodeURIComponent(threadId)}`;
}

function footerText(footer: LifecycleFooter, copy: LifecycleCopy): string[] {
  return [
    "--",
    footer.senderLine,
    footer.postalAddress,
    "",
    `${copy.footerPreferences}: ${footer.preferencesUrl}`,
    `${copy.footerUnsubscribe}: ${footer.unsubscribeUrl}`,
  ];
}

function footerHtml(footer: LifecycleFooter, copy: LifecycleCopy): string[] {
  return [
    `<p>${escapeHtml(footer.senderLine)}<br>${escapeHtml(footer.postalAddress)}</p>`,
    `<p><a href="${escapeHtml(footer.preferencesUrl)}">${escapeHtml(copy.footerPreferences)}</a> · <a href="${escapeHtml(footer.unsubscribeUrl)}">${escapeHtml(copy.footerUnsubscribe)}</a></p>`,
  ];
}

function assemble(
  subject: string,
  preview: string,
  copy: LifecycleCopy,
  footer: LifecycleFooter,
  textBody: string[],
  htmlBody: string[],
): LifecycleRenderedEmail {
  requireFooter(footer);
  const text = [...textBody, "", ...footerText(footer, copy), ""].join("\n");
  const html = [
    `<div hidden>${escapeHtml(preview)}</div>`,
    ...htmlBody,
    ...footerHtml(footer, copy),
  ].join("\n");
  return { subject, preview, text, html };
}

function linkText(label: string, url: string): string {
  return `${label} ${url}`;
}

function linkHtml(label: string, url: string): string {
  return `<p><a href="${escapeHtml(url)}">${escapeHtml(label)}</a></p>`;
}

export type LineLetterInput = {
  cadence: "daily" | "weekly";
  /** The daily line head text. Body only — never subject or preview. */
  lineText: string;
  /** Optional one-line gloss from the line table (never stitch text). */
  gloss?: string | null;
  dailyLineId: string;
  /** Weekly variant only: open door thread ids (at most three render). */
  doorThreadIds?: readonly string[];
  locale?: string;
  baseUrl: string;
  footer: LifecycleFooter;
};

/**
 * The Today's Line letter (growth §2): under 120 words plus footer,
 * plain-text first with a minimal HTML twin. The line itself sits in
 * the body only; subject and preview never carry it.
 */
export function renderLineLetter(input: LineLetterInput): LifecycleRenderedEmail {
  const copy = copyFor(input.locale);
  const baseUrl = requireBaseUrl(input.baseUrl);
  const lineText = requireText(input.lineText, "line text", 1000);
  const dailyLineId = requireText(input.dailyLineId, "daily line id", 128);
  const gloss = input.gloss ? requireText(input.gloss, "gloss", 300) : null;
  const url = lineUrl(baseUrl, dailyLineId);

  const textBody = [copy.lineLabel, "", lineText];
  const htmlBody = [
    `<p>${escapeHtml(copy.lineLabel)}</p>`,
    `<p><em>${escapeHtml(lineText)}</em></p>`,
  ];
  if (gloss) {
    textBody.push("", `${copy.lineGlossLabel} ${gloss}`);
    htmlBody.push(`<p>${escapeHtml(copy.lineGlossLabel)} ${escapeHtml(gloss)}</p>`);
  }
  textBody.push("", linkText(copy.lineContinue, url));
  htmlBody.push(linkHtml(copy.lineContinue, url));

  if (input.cadence === "weekly") {
    const doors = (input.doorThreadIds ?? []).slice(0, 3);
    if (doors.length > 0) {
      textBody.push("", copy.doorsIntro);
      for (const threadId of doors) {
        textBody.push(linkText(copy.doorRead, threadUrl(baseUrl, threadId)));
      }
      htmlBody.push(`<p>${escapeHtml(copy.doorsIntro)}</p>`);
      for (const threadId of doors) {
        htmlBody.push(linkHtml(copy.doorRead, threadUrl(baseUrl, threadId)));
      }
    }
  }
  return assemble(
    copy.lineSubject,
    copy.linePreview,
    copy,
    input.footer,
    textBody,
    htmlBody,
  );
}

/** One text-free digest line: a kind and a thread id, nothing quotable. */
export type DigestLineInput = { kind: "moved" | "knotted"; threadId: string };

export type ThreadDigestInput = {
  /** At most three lines render; extra lines roll to the next slot (WP-C). */
  lines: readonly DigestLineInput[];
  locale?: string;
  baseUrl: string;
  footer: LifecycleFooter;
};

/** The coalesced thread digest (≤3 lines, text-free; a knot rides here). */
export function renderThreadDigest(input: ThreadDigestInput): LifecycleRenderedEmail {
  const copy = copyFor(input.locale);
  const baseUrl = requireBaseUrl(input.baseUrl);
  const lines = (input.lines ?? []).slice(0, 3);
  if (lines.length === 0) {
    throw new Error("lifecycle digest needs at least one line.");
  }
  const textBody: string[] = [];
  const htmlBody: string[] = [];
  for (const line of lines) {
    const sentence = line.kind === "knotted" ? copy.digestKnotted : copy.digestMoved;
    const url = threadUrl(baseUrl, requireText(line.threadId, "thread id", 128));
    textBody.push(linkText(sentence, url));
    htmlBody.push(
      `<p>${escapeHtml(sentence)} <a href="${escapeHtml(url)}">${escapeHtml(copy.digestRead)}</a></p>`,
    );
  }
  return assemble(
    copy.digestSubject,
    copy.digestSubject,
    copy,
    input.footer,
    textBody,
    htmlBody,
  );
}

export type InvitePromptInput = {
  /** Inviter pen name under the bell's F12 rule, or null to stay anonymous. */
  inviterPenName: string | null;
  threadId: string;
  locale?: string;
  baseUrl: string;
  footer: LifecycleFooter;
};

/** The 48h invite prompt: names the inviter only when the caller cleared F12. */
export function renderInvitePrompt(input: InvitePromptInput): LifecycleRenderedEmail {
  const copy = copyFor(input.locale);
  const baseUrl = requireBaseUrl(input.baseUrl);
  const url = threadUrl(baseUrl, requireText(input.threadId, "thread id", 128));
  let sentence = copy.inviteUnnamed;
  if (input.inviterPenName !== null) {
    const name = requireText(input.inviterPenName, "inviter pen name", 64);
    if (/[\u0000-\u001f\u007f]/.test(name)) {
      throw new Error("lifecycle inviter pen name has control characters.");
    }
    sentence = copy.inviteNamed(name);
  }
  return assemble(
    copy.inviteSubject,
    copy.inviteSubject,
    copy,
    input.footer,
    [linkText(sentence, url)],
    [`<p>${escapeHtml(sentence)} <a href="${escapeHtml(url)}">${escapeHtml(copy.digestRead)}</a></p>`],
  );
}

export type OnboardingInput = {
  dailyLineId?: string | null;
  locale?: string;
  baseUrl: string;
  footer: LifecycleFooter;
};

function onboardingUrl(baseUrl: string, dailyLineId?: string | null): string {
  return dailyLineId ? lineUrl(baseUrl, dailyLineId) : `${baseUrl}/`;
}

/** 48h after claim, unpublished only (WP-C decides eligibility). Text-free. */
export function renderOnboardingDoor(input: OnboardingInput): LifecycleRenderedEmail {
  const copy = copyFor(input.locale);
  const baseUrl = requireBaseUrl(input.baseUrl);
  const url = onboardingUrl(baseUrl, input.dailyLineId);
  return assemble(
    copy.onboardingDoorSubject,
    copy.onboardingDoorSubject,
    copy,
    input.footer,
    [linkText(copy.onboardingDoorBody, url)],
    [linkHtml(copy.onboardingDoorBody, url)],
  );
}

/** Day 7, unpublished only. Text-free. */
export function renderOnboardingRead(input: OnboardingInput): LifecycleRenderedEmail {
  const copy = copyFor(input.locale);
  const baseUrl = requireBaseUrl(input.baseUrl);
  const url = onboardingUrl(baseUrl, input.dailyLineId);
  return assemble(
    copy.onboardingReadSubject,
    copy.onboardingReadSubject,
    copy,
    input.footer,
    [linkText(copy.onboardingReadBody, url)],
    [linkHtml(copy.onboardingReadBody, url)],
  );
}

export type ReturnTouchInput = {
  variant: "day14" | "day30";
  /** Landing thread when one exists; capacity-gated by WP-C (G1). */
  threadId?: string | null;
  locale?: string;
  baseUrl: string;
  footer: LifecycleFooter;
};

/** Capacity-gated return touch: day-14 factual, day-30 downgrade offer. */
export function renderReturnTouch(input: ReturnTouchInput): LifecycleRenderedEmail {
  const copy = copyFor(input.locale);
  const baseUrl = requireBaseUrl(input.baseUrl);
  const sentence = input.variant === "day30" ? copy.returnDay30 : copy.returnDay14;
  const url = input.threadId
    ? threadUrl(baseUrl, requireText(input.threadId, "thread id", 128))
    : `${baseUrl}/`;
  return assemble(
    copy.returnSubject,
    copy.returnSubject,
    copy,
    input.footer,
    [linkText(sentence, url)],
    [`<p>${escapeHtml(sentence)} <a href="${escapeHtml(url)}">${escapeHtml(copy.returnRead)}</a></p>`],
  );
}

export type BoundMonthInput = {
  locale?: string;
  baseUrl: string;
  footer: LifecycleFooter;
};

/** Bound-month note: a link to `/me` only, nothing attached. */
export function renderBoundMonth(input: BoundMonthInput): LifecycleRenderedEmail {
  const copy = copyFor(input.locale);
  const baseUrl = requireBaseUrl(input.baseUrl);
  const url = `${baseUrl}/me`;
  return assemble(
    copy.boundSubject,
    copy.boundSubject,
    copy,
    input.footer,
    [linkText(copy.boundBody, url)],
    [linkHtml(copy.boundOpen, url)],
  );
}

export type ProductNoteInput = {
  /** Founder-authored plain words (≤ quarterly, WP-C gates cadence). */
  bodyText: string;
  locale?: string;
  baseUrl: string;
  footer: LifecycleFooter;
};

/** Product note: material change in plain words, founder text verbatim. */
export function renderProductNote(input: ProductNoteInput): LifecycleRenderedEmail {
  const copy = copyFor(input.locale);
  requireBaseUrl(input.baseUrl);
  const body = requireText(input.bodyText, "product note body", 4000);
  const paragraphs = body.split(/\n{2,}/).map((p) => p.trim()).filter((p) => p !== "");
  return assemble(
    copy.productSubject,
    copy.productSubject,
    copy,
    input.footer,
    paragraphs,
    paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`),
  );
}

/**
 * Content payload for one lifecycle send, discriminated by template
 * base. WP-C/E build this from server-side reads; the mailer renders
 * it with the footer it builds from env (never caller-supplied).
 */
export type LifecycleContent =
  | ({ template: "line-letter" } & Omit<LineLetterInput, "locale" | "baseUrl" | "footer">)
  | ({ template: "thread-digest" } & Omit<ThreadDigestInput, "locale" | "baseUrl" | "footer">)
  | ({ template: "invite-prompt" } & Omit<InvitePromptInput, "locale" | "baseUrl" | "footer">)
  | ({ template: "onboarding-door" } & Omit<OnboardingInput, "locale" | "baseUrl" | "footer">)
  | ({ template: "onboarding-read" } & Omit<OnboardingInput, "locale" | "baseUrl" | "footer">)
  | ({ template: "return-touch" } & Omit<ReturnTouchInput, "locale" | "baseUrl" | "footer">)
  | ({ template: "bound-month" } & Omit<BoundMonthInput, "locale" | "baseUrl" | "footer">)
  | ({ template: "product-note" } & Omit<ProductNoteInput, "locale" | "baseUrl" | "footer">);

/** Render any lifecycle content payload in the locale its key selects. */
export function renderLifecycleContent(args: {
  content: LifecycleContent;
  locale?: string;
  baseUrl: string;
  footer: LifecycleFooter;
}): LifecycleRenderedEmail {
  const { content, locale, baseUrl, footer } = args;
  const shared = { locale, baseUrl, footer };
  switch (content.template) {
    case "line-letter":
      return renderLineLetter({ ...content, ...shared });
    case "thread-digest":
      return renderThreadDigest({ ...content, ...shared });
    case "invite-prompt":
      return renderInvitePrompt({ ...content, ...shared });
    case "onboarding-door":
      return renderOnboardingDoor({ ...content, ...shared });
    case "onboarding-read":
      return renderOnboardingRead({ ...content, ...shared });
    case "return-touch":
      return renderReturnTouch({ ...content, ...shared });
    case "bound-month":
      return renderBoundMonth({ ...content, ...shared });
    case "product-note":
      return renderProductNote({ ...content, ...shared });
  }
}
