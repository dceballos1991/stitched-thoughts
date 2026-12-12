import { appendFileSync } from "node:fs";
import type {
  Mailer,
  PasskeyNoticeKind,
  SendMagicLinkInput,
  SendOwnerRevealAlertInput,
  SendPasskeyNoticeInput,
} from "./mailer-contract";

// Dev/preview Mailer (R14): captures every send to an in-memory outbox
// (readable by tests) and, when FAKE_MAIL_OUTBOX_FILE is set, appends
// one JSON line per capture so Playwright specs running against a
// separate dev-server process can read the magic link. Unreachable in
// production: core throws at init when fake is selected together with
// a production Resend key (see assertFakeTransportAllowed).

export type FakeMailMessage =
  | { kind: "magic-link"; to: string; url: string }
  | { kind: "passkey-notice"; to: string; noticeKind: PasskeyNoticeKind }
  | {
      kind: "owner-reveal-alert";
      to: string;
      stitchId: string;
      moderatorId: string;
      at: string;
    }
  | {
      kind: "moderation-budget-alert";
      to: string;
      alertKind: string;
      month: string;
      at: string;
    };

export const fakeOutbox: FakeMailMessage[] = [];

export function clearFakeOutbox(): void {
  fakeOutbox.length = 0;
}

function capture(message: FakeMailMessage): void {
  fakeOutbox.push(message);
  const file = process.env.FAKE_MAIL_OUTBOX_FILE?.trim();
  if (file) {
    try {
      appendFileSync(file, `${JSON.stringify(message)}\n`, "utf8");
    } catch {
      // The in-memory outbox still holds the capture; the file mirror
      // is a test convenience only.
    }
  }
}

export function createFakeMailer(): Mailer {
  return {
    async sendMagicLink(input: SendMagicLinkInput) {
      capture({ kind: "magic-link", to: input.to, url: input.url });
      return { sent: true };
    },
    async sendPasskeyNotice(input: SendPasskeyNoticeInput) {
      capture({ kind: "passkey-notice", to: input.to, noticeKind: input.kind });
    },
    async sendModerationBudgetAlert(input) {
      capture({
        kind: "moderation-budget-alert",
        to: input.to,
        alertKind: input.kind,
        month: input.month,
        at: input.at.toISOString(),
      });
    },
    async sendOwnerRevealAlert(input: SendOwnerRevealAlertInput) {
      capture({
        kind: "owner-reveal-alert",
        to: input.to,
        stitchId: input.stitchId,
        moderatorId: input.moderatorId,
        at: input.at.toISOString(),
      });
    },
  };
}

/**
 * Fake transport is allowed unless a production Resend key is present.
 * Production-mode previews set MAIL_TRANSPORT=fake with no production
 * key (or a re_test_ key) and must select fake cleanly; fake selected
 * together with a live key would send real mail to captured
 * addresses, so auth init throws instead.
 */
export function assertFakeTransportAllowed(env: {
  RESEND_API_KEY?: string | undefined;
}): void {
  const key = env.RESEND_API_KEY?.trim() ?? "";
  if (key !== "" && !key.startsWith("re_test_")) {
    throw new Error(
      "MAIL_TRANSPORT=fake must not be combined with a production RESEND_API_KEY.",
    );
  }
}
