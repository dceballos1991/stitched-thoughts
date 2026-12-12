// Cloudflare Turnstile verification by plain fetch (D-23). No SDK
// anywhere. Fail closed: true only on HTTP 200 with success:true;
// network error, timeout, a missing secret, or any other shape is
// false.

export const TURNSTILE_VERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const TURNSTILE_TIMEOUT_MS = 5_000;

export type TurnstileFetch = (
  input: string,
  init: { method: string; body: URLSearchParams; signal: AbortSignal },
) => Promise<{ status: number; json(): Promise<unknown> }>;

export async function verifyTurnstile(
  token: string,
  options: {
    secret?: string | undefined;
    fetchFn?: TurnstileFetch | undefined;
  } = {},
): Promise<boolean> {
  if (!token) {
    return false;
  }
  const secret = options.secret ?? process.env.TURNSTILE_SECRET_KEY?.trim() ?? "";
  if (!secret) {
    return false;
  }
  const fetchFn = options.fetchFn ?? (globalThis.fetch as TurnstileFetch);
  try {
    const response = await fetchFn(TURNSTILE_VERIFY_URL, {
      method: "POST",
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(TURNSTILE_TIMEOUT_MS),
    });
    if (response.status !== 200) {
      return false;
    }
    const payload: unknown = await response.json();
    return (
      typeof payload === "object" &&
      payload !== null &&
      (payload as { success?: unknown }).success === true
    );
  } catch {
    return false;
  }
}

/** True when a Turnstile secret is configured (gate enforced). */
export function turnstileConfigured(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY?.trim());
}
