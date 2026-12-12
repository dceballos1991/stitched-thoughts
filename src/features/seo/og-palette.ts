// sRGB mirrors of the paper tokens for the OG renderer (seo-B).
//
// Satori (next/og) cannot resolve the oklch values in
// src/styles/tokens.css, so the card colours are converted here once,
// each line naming the token it mirrors. The light scheme always
// renders: unfurl surfaces show the image as-is in both schemes.
// Values recomputed from the tokens (oklch -> sRGB; alpha tokens
// composited over --st-paper). Update alongside tokens.css.

export const OG_PAPER = "#f5f2ea"; // tokens-ok: --st-paper
export const OG_PAPER_RAISED = "#faf8f2"; // tokens-ok: --st-paper-raised
export const OG_INK = "#25231c"; // tokens-ok: --st-ink
export const OG_INK_SOFT = "#5f5d56"; // tokens-ok: --st-ink-soft composited on paper
export const OG_RULE_STRONG = "#838079"; // tokens-ok: --st-rule-strong composited on paper
export const OG_RULE = "#d8d5cd"; // tokens-ok: --st-rule composited on paper
