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
