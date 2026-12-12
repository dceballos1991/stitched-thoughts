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
  seedLabel: string;
  doorsIntro: string;
  doorRead: string;
  doorJoiner: string;
  /** Text-free door state (no terminal stop; the join adds it). */
  doorOpenState: string;
  /** Canonical thread form → localized door noun (with article where
   * the language has one); null for a form this locale does not name. */
  doorForm: (form: string) => string | null;
  doorHands: (count: number) => string;
  inviteCta: string;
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
  seedLabel: "seed:",
  doorsIntro: "still open.",
  doorRead: "read it.",
  doorJoiner: ", ",
  doorOpenState: "still open",
  doorForm: (form) => {
    if (!["story", "poem", "lyric", "fragment"].includes(form)) return null;
    return `${/^[aeiou]/.test(form) ? "an" : "a"} ${form}`;
  },
  doorHands: (count) => `${count} hand${count === 1 ? "" : "s"}`,
  inviteCta: "add a stitch.",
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
  seedLabel: "semilla:",
  doorsIntro: "aún abiertos.",
  doorRead: "léelo.",
  doorJoiner: ", ",
  doorOpenState: "aún abierto",
  doorForm: (form) =>
    ({
      story: "una historia",
      poem: "un poema",
      lyric: "una lírica",
      fragment: "un fragmento",
    })[form] ?? null,
  doorHands: (count) => `${count} mano${count === 1 ? "" : "s"}`,
  inviteCta: "añade una puntada.",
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
  seedLabel: "種：",
  doorsIntro: "まだ開かれています。",
  doorRead: "読む。",
  doorJoiner: "、",
  doorOpenState: "まだ開かれています",
  doorForm: (form) =>
    ({
      story: "物語",
      poem: "詩",
      lyric: "歌",
      fragment: "断片",
    })[form] ?? null,
  doorHands: (count) => `${count}つの手`,
  inviteCta: "一針加える。",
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

// Email-safe mirrors of src/styles/tokens.css (oklch composited to hex
// over the paper ground): washi paper, sumi ink, one vermilion seal.
// Light values ride inline styles; the <style> below carries the dark
// ground truth for clients that honour prefers-color-scheme.
const C = { paper: "#f5f2ea", raised: "#faf8f2", sunken: "#eee9df", ink: "#25231c", soft: "#5f5d56", faint: "#65635c", rule: "#d8d5cd", ruleStrong: "#838079", seal: "#c2452c" } as const; // tokens-ok
const D = { paper: "#181612", raised: "#201e19", ink: "#e8e4da", soft: "#b2afa6", faint: "#9d9a92", rule: "#35332e", ruleStrong: "#73716a", seal: "#db6143" } as const; // tokens-ok

const SERIF =
  "'Iowan Old Style', Georgia, 'Palatino Linotype', Palatino, 'Hiragino Mincho ProN', 'Yu Mincho', 'Noto Serif JP', 'Times New Roman', serif";
const MONO =
  "ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";

function fSerif(size: number, extra = ""): string {
  return `font-family:${SERIF};font-size:${size}px;${extra}`; // tokens-ok
}

function fMono(size: number, extra = ""): string {
  return `font-family:${MONO};font-size:${size}px;${extra}`; // tokens-ok
}

const EMAIL_STYLE = [
  ":root{color-scheme:light dark;}",
  `html,body{background-color:${C.paper};}`,
  "body{margin:0;padding:0;}",
  "table{border-collapse:collapse;}",
  "a{text-decoration:none;}",
  "@media (prefers-color-scheme:dark){",
  `html,body{background-color:${D.paper} !important;}`,
  `.st-outer{background-color:${D.paper} !important;}`,
  `.st-sheet{background-color:${D.raised} !important;}`,
  `.st-ink{color:${D.ink} !important;}`,
  `.st-soft{color:${D.soft} !important;}`,
  `.st-faint{color:${D.faint} !important;}`,
  `.st-rule{border-color:${D.rule} !important;}`,
  `.st-rule-strong{border-color:${D.ruleStrong} !important;}`,
  `.st-seal{color:${D.seal} !important;}`,
  `.st-btn-cell{background-color:${D.raised} !important;}`,
  "}",
  "@media only screen and (max-width:620px){",
  ".st-pad{padding-left:22px !important;padding-right:22px !important;}",
  ".st-hero{font-size:24px !important;}",
  "}",
].join("\n");

function shellHtml(
  preview: string,
  copy: LifecycleCopy,
  footer: LifecycleFooter,
  blocks: string[],
): string {
  const footLink = (url: string, label: string) =>
    `<a href="${escapeHtml(url)}" class="st-soft" style="${fMono(12)}line-height:18px;color:${C.soft};text-decoration:underline;">${escapeHtml(label)}</a>`;
  return [
    `<div hidden aria-hidden="true">${escapeHtml(preview)}&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;</div>`,
    `<style>${EMAIL_STYLE}</style>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.paper}"><tr><td align="center" class="st-outer" bgcolor="${C.paper}" style="background-color:${C.paper};padding:0;">`,
    `<table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" class="st-sheet" bgcolor="${C.raised}" style="width:100%;max-width:560px;background-color:${C.raised};">`,
    `<tr><td class="st-pad" style="padding:40px 40px 0 40px;">`,
    `<div style="padding-bottom:20px;border-bottom:1px solid ${C.rule};" class="st-rule"><span class="st-seal" style="color:${C.seal};font-size:9px;vertical-align:2px;">●</span> <span class="st-ink" style="${fSerif(19)}color:${C.ink};">stitched thoughts.</span></div>`,
    `</td></tr>`,
    `<tr><td class="st-pad" style="padding:28px 40px 0 40px;">${blocks.join("\n")}</td></tr>`,
    `<tr><td class="st-pad" style="padding:36px 40px 40px 40px;">`,
    `<div class="st-rule" style="border-top:1px solid ${C.rule};padding-top:18px;">`,
    `<div class="st-faint" style="${fMono(12)}line-height:19px;color:${C.faint};">${escapeHtml(footer.senderLine)}<br>${escapeHtml(footer.postalAddress)}</div>`,
    `<div style="${fMono(12)}line-height:19px;padding-top:8px;">${footLink(footer.preferencesUrl, copy.footerPreferences)} <span class="st-faint" style="color:${C.faint};">·</span> ${footLink(footer.unsubscribeUrl, copy.footerUnsubscribe)}</div>`,
    `</div>`,
    `</td></tr>`,
    `</table>`,
    `</td></tr></table>`,
  ].join("\n");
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
  const html = shellHtml(preview, copy, footer, htmlBody);
  return { subject, preview, text, html };
}

function linkText(label: string, url: string): string {
  return `${label} ${url}`;
}

function labelBlock(text: string): string {
  return `<div class="st-faint" style="${fMono(11)}line-height:16px;letter-spacing:0.08em;text-transform:uppercase;color:${C.faint};padding-bottom:14px;">${escapeHtml(text)}</div>`;
}

function heroBlock(text: string): string {
  return `<div class="st-hero st-ink" style="${fSerif(28)}font-style:italic;line-height:1.45;color:${C.ink};padding-bottom:16px;">${escapeHtml(text)}</div>`;
}

function bodyBlock(text: string): string {
  return `<div class="st-soft" style="${fSerif(18)}line-height:1.6;color:${C.soft};padding-bottom:22px;">${escapeHtml(text)}</div>`;
}

function metaBlock(htmlInner: string): string {
  return `<div class="st-soft" style="${fMono(12)}line-height:19px;color:${C.soft};padding-bottom:22px;">${htmlInner}</div>`;
}

function buttonBlock(label: string, url: string): string {
  return `<div style="padding-bottom:6px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td class="st-btn-cell st-rule-strong" bgcolor="${C.raised}" style="border:1px solid ${C.ruleStrong};border-radius:2px;background-color:${C.raised};"><a href="${escapeHtml(url)}" class="st-ink" style="display:inline-block;padding:11px 20px;${fMono(13)}line-height:18px;color:${C.ink};text-decoration:none;">${escapeHtml(label)}</a></td></tr></table></div>`;
}

function inlineLinkBlock(sentence: string, url: string, cta: string): string {
  return `<div class="st-soft" style="${fSerif(18)}line-height:1.6;color:${C.soft};padding-bottom:22px;">${escapeHtml(sentence)} <a href="${escapeHtml(url)}" class="st-ink" style="${fSerif(18)}color:${C.ink};text-decoration:underline;white-space:nowrap;">${escapeHtml(cta)}</a></div>`;
}

/** One weekly door, described text-free: form, hands, still-open state. */
export type LineLetterDoor = {
  threadId: string;
  /** Canonical thread form (story · poem · lyric · fragment); anything
   * else is ignored rather than rendered, so no stitch text can ride. */
  form?: string | null;
  /** Hands in the thread; counts only, never names. */
  hands?: number | null;
};

export type LineLetterInput = {
  cadence: "daily" | "weekly";
  /** The daily line head text. Body only — never subject or preview. */
  lineText: string;
  /** Optional one-line gloss from the line table (never stitch text). */
  gloss?: string | null;
  /** Today's seed word (from the day's seed entry); renders with its gloss. */
  seedWord?: string | null;
  /** The seed word's one-line gloss (no terminal stop; the letter adds it). */
  seedGloss?: string | null;
  dailyLineId: string;
  /** Weekly doors with text-free descriptors (at most three render). */
  doors?: readonly LineLetterDoor[];
  /** Legacy weekly door thread ids (at most three render); `doors` wins. */
  doorThreadIds?: readonly string[];
  locale?: string;
  baseUrl: string;
  footer: LifecycleFooter;
};

function doorDescription(copy: LifecycleCopy, door: LineLetterDoor): string {
  const parts: string[] = [];
  const form = typeof door.form === "string" ? door.form.trim().toLowerCase() : "";
  const formPart = form !== "" ? copy.doorForm(form) : null;
  if (formPart) parts.push(formPart);
  if (
    typeof door.hands === "number" &&
    Number.isInteger(door.hands) &&
    door.hands >= 1 &&
    door.hands <= 64
  ) {
    parts.push(copy.doorHands(door.hands));
  }
  parts.push(copy.doorOpenState);
  return `${parts.join(copy.doorJoiner)}.`;
}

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
  const seedWord = input.seedWord
    ? requireText(input.seedWord, "seed word", 64)
    : null;
  const seedGloss = input.seedGloss
    ? requireText(input.seedGloss, "seed gloss", 300)
    : null;
  const url = lineUrl(baseUrl, dailyLineId);

  const textBody = [copy.lineLabel, "", lineText];
  const htmlBody = [labelBlock(copy.lineLabel), heroBlock(lineText)];
  if (seedWord) {
    const seedLine = seedGloss
      ? `${copy.seedLabel} ${seedWord} — ${seedGloss}.`
      : `${copy.seedLabel} ${seedWord}.`;
    textBody.push("", seedLine);
    htmlBody.push(
      metaBlock(
        `${escapeHtml(copy.seedLabel)} <span class="st-ink" style="color:${C.ink};">${escapeHtml(seedWord)}</span>${seedGloss ? ` — ${escapeHtml(seedGloss)}.` : "."}`,
      ),
    );
  } else if (gloss) {
    textBody.push("", `${copy.lineGlossLabel} ${gloss}`);
    htmlBody.push(metaBlock(`${escapeHtml(copy.lineGlossLabel)} ${escapeHtml(gloss)}`));
  }
  textBody.push("", linkText(copy.lineContinue, url));
  htmlBody.push(buttonBlock(copy.lineContinue, url));

  if (input.cadence === "weekly") {
    const described: LineLetterDoor[] = (input.doors ?? []).map((d) => ({
      threadId: requireText(d.threadId, "door thread id", 128),
      form: d.form ?? null,
      hands: d.hands ?? null,
    }));
    const seen = new Set(described.map((d) => d.threadId));
    for (const threadId of input.doorThreadIds ?? []) {
      const id = requireText(threadId, "door thread id", 128);
      if (!seen.has(id)) {
        described.push({ threadId: id, form: null, hands: null });
        seen.add(id);
      }
    }
    const doors = described.slice(0, 3);
    if (doors.length > 0) {
      textBody.push("", copy.doorsIntro);
      htmlBody.push(
        `<div style="padding-top:22px;">${labelBlock(copy.doorsIntro)}</div>`,
      );
      for (const door of doors) {
        const doorUrl = threadUrl(baseUrl, door.threadId);
        const description = doorDescription(copy, door);
        textBody.push(linkText(description, doorUrl));
        htmlBody.push(
          `<div class="st-rule" style="border-top:1px solid ${C.rule};padding:13px 0;"><a href="${escapeHtml(doorUrl)}" class="st-soft" style="${fSerif(17)}font-style:italic;line-height:24px;color:${C.soft};text-decoration:underline;">${escapeHtml(description)}</a></div>`,
        );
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
    htmlBody.push(inlineLinkBlock(sentence, url, copy.digestRead));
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
    [bodyBlock(sentence), buttonBlock(copy.inviteCta, url)],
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
    [bodyBlock(copy.onboardingDoorBody), buttonBlock(copy.lineContinue, url)],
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
    [bodyBlock(copy.onboardingReadBody), buttonBlock(copy.lineContinue, url)],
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
    [bodyBlock(sentence), buttonBlock(copy.returnRead, url)],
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
    [bodyBlock(copy.boundBody), buttonBlock(copy.boundOpen, url)],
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
    paragraphs.map((p) => bodyBlock(p)),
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
