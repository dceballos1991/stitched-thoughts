"use client";

// The letter's one invitation, as a client island so the letter
// itself stays a server component: the themed primary button,
// linking home where a thread begins.

import type { ReactNode } from "react";
import { IntentLink, buttonClassName } from "@/ui";

export function StartThreadLink(): ReactNode {
  return (
    <IntentLink href="/" className={buttonClassName("primary", "md")}>
      start a thread
    </IntentLink>
  );
}
