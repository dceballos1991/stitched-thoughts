"use client";

/*
 * The header sound icon (ux apply R6): three candidates were drawn and
 * shot at 16px in both themes on /kit — a single hanging tube with a
 * striker, a speaker with soft arcs, and a furin wind-bell with a paper
 * strip — because the old three-tube chime merged into a kanji-like
 * block at 16px and sat confusingly beside the notification bell. The
 * winner is `SoundBellIcon` below (kept name/API); the other two stay
 * exported here as the record of the choice. States are shared: muted
 * reads under a soft diagonal stroke, on adds one sound arc, music a
 * second.
 */
import type { SVGProps } from "react";
import { cx } from "../cx";

export type SoundIconProps = { muted?: boolean; music?: boolean } & SVGProps<SVGSVGElement>;

const MUTE_STROKE = "M3.6 21.4 C8.6 16 15 9.2 20.4 2.8";

function SoundSvg({
  muted = false,
  className,
  strokeWidth = 1.5,
  children,
  ...props
}: SoundIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cx("size-4 shrink-0", className)}
      {...props}
    >
      {children}
      {muted ? <path d={MUTE_STROKE} /> : null}
    </svg>
  );
}

/** Candidate A: one hanging tube, a striker below it, arcs when on. */
export function SoundChimeIcon({ muted = false, music = false, ...props }: SoundIconProps) {
  return (
    <SoundSvg muted={muted} {...props}>
      <path d="M12 1.8 V4" />
      <path d="M4.8 5.4 C8.8 4.6 15.2 4.6 19.2 5.4" />
      <rect
        x="10.7"
        y="7"
        width="2.6"
        height="9.2"
        rx="1.3"
        transform={muted ? undefined : "rotate(5 12 7)"}
      />
      <path d="M12 16.2 V18.2" />
      <circle cx="12" cy="19.7" r="1.5" />
      {!muted ? <path d="M16.6 9.6 C17.6 11.2 17.6 13.4 16.6 15" /> : null}
      {music && !muted ? <path d="M19 7.8 C20.2 10.2 20.2 14.4 19 16.8" /> : null}
    </SoundSvg>
  );
}

/** Candidate B: a speaker with soft arcs. */
export function SoundSpeakerIcon({ muted = false, music = false, ...props }: SoundIconProps) {
  return (
    <SoundSvg muted={muted} {...props}>
      <path d="M4 9.5v5h3.5L13 19V5L7.5 9.5H4z" />
      {!muted ? <path d="M16.2 9.3 C17.2 11 17.2 13 16.2 14.7" /> : null}
      {music && !muted ? <path d="M18.7 7.5 C20.1 9.9 20.1 14.1 18.7 16.5" /> : null}
    </SoundSvg>
  );
}

/** Candidate C: a furin dome with a hanging paper strip. */
export function SoundFurinIcon({ muted = false, music = false, ...props }: SoundIconProps) {
  return (
    <SoundSvg muted={muted} {...props}>
      <path d="M12 1.8 V4.6" />
      <path d="M5.8 11.5 a6.2 6.2 0 0 1 12.4 0" />
      <path d="M4.2 11.5 H19.8" />
      <rect
        x="11"
        y="15.6"
        width="2"
        height="5.8"
        rx="0.9"
        transform={muted ? undefined : "rotate(4 12 15.6)"}
      />
      <path d="M12 11.5 V15.6" />
      <circle cx="12" cy="14" r="1.1" />
      {!muted ? <path d="M20.7 7.2 C21.3 8.8 21.3 10.6 20.7 12.2" /> : null}
      {music && !muted ? <path d="M2.9 7.2 C2.3 8.8 2.3 10.6 2.9 12.2" /> : null}
    </SoundSvg>
  );
}

/**
 * The chosen header icon (R6): candidate B, the speaker — at 16px in
 * both themes (ux/apply/ua-header/sound-candidates-*.png) it stays
 * readable while the one-tube chime still merges into a small block
 * and the furin reads as a canopy; it also never resembles the
 * notification bell beside it. Muted reads as the diagonal alone, on
 * as one arc, music as two. The toggle renders it at size-5 so the
 * arcs survive.
 */
export function SoundBellIcon(props: SoundIconProps) {
  return <SoundSpeakerIcon {...props} />;
}
