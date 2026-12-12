// The Mailer contract (plan 03 owns the interface; plan 12 owns the
// Resend implementation and templates). `sendMagicLink` resolves
// `{sent:false}` on the suppressed path (no provider call) and on
// provider failure; callers record successful-send rate buckets only
// on `sent:true`.

export type SendMagicLinkInput = {
  to: string;
  url: string;
};

export type SendMagicLinkResult = {
  sent: boolean;
};

export type PasskeyNoticeKind = "added" | "removed";

export type SendPasskeyNoticeInput = {
  to: string;
  kind: PasskeyNoticeKind;
};

export type SendOwnerRevealAlertInput = {
  to: string;
  stitchId: string;
  moderatorId: string;
  at: Date;
};

export type ModerationBudgetAlertKind = "alarm" | "hard-stop" | "holds-tripwire";

export type SendModerationBudgetAlertInput = {
  to: string;
  kind: ModerationBudgetAlertKind;
  spendUsd: number;
  budgetUsd: number | null;
  month: string;
  at: Date;
  /** Month/hour-scoped dedupe scope supplied by the caller (plan 20). */
  dedupeScope: string;
};

export interface Mailer {
  sendMagicLink(input: SendMagicLinkInput): Promise<SendMagicLinkResult>;
  sendPasskeyNotice(input: SendPasskeyNoticeInput): Promise<void>;
  sendOwnerRevealAlert(input: SendOwnerRevealAlertInput): Promise<void>;
  /**
   * Founder moderation budget alarm (plan 20, M6). Optional: fakes and
   * older implementations omit it; callers report the gap via
   * captureServerError and never block the review drain on mail.
   */
  sendModerationBudgetAlert?(
    input: SendModerationBudgetAlertInput,
  ): Promise<void>;
}
