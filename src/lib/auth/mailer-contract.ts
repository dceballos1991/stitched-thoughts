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

export interface Mailer {
  sendMagicLink(input: SendMagicLinkInput): Promise<SendMagicLinkResult>;
  sendPasskeyNotice(input: SendPasskeyNoticeInput): Promise<void>;
  sendOwnerRevealAlert(input: SendOwnerRevealAlertInput): Promise<void>;
}
