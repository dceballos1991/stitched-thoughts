// Canonical email form (D-23): NFC, trim, lowercase; googlemail.com
// folds to gmail.com; dot and +tag stripping apply to gmail domains
// only. Non-gmail aliases stay distinct accounts (accepted residual,
// bounded by the cohort buckets in rate-limit.ts).

export function canonicalEmail(email: string): string {
  const normalized = email.normalize("NFC").trim().toLowerCase();
  const at = normalized.lastIndexOf("@");
  if (at <= 0 || at === normalized.length - 1) {
    return normalized;
  }
  let local = normalized.slice(0, at);
  let domain = normalized.slice(at + 1);
  if (domain === "googlemail.com") {
    domain = "gmail.com";
  }
  if (domain === "gmail.com") {
    const plus = local.indexOf("+");
    if (plus >= 0) {
      local = local.slice(0, plus);
    }
    local = local.replace(/\./g, "");
  }
  return `${local}@${domain}`;
}

/** The domain part of an already-canonical email ("" when malformed). */
export function emailDomain(email: string): string {
  const at = email.lastIndexOf("@");
  return at >= 0 ? email.slice(at + 1) : "";
}
