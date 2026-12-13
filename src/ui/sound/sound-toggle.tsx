"use client";

/*
 * The header sound control (ui1, wave 2 W1): the chime, a short label
 * naming the current setting on wider screens, and — before any choice
 * has been made — one gentle sway of the chime, inviting the first
 * turn-on. The same control in the same place signed in or out; it
 * opens the menu of the three sound settings, the current one checked.
 * Choosing "no sound." plays its click first, so the last thing heard
 * is the switch itself; choosing a sound on sets it, then confirms.
 * The setting persists per account through the sound provider (default
 * off, D-18); the menu is the UI SDK menu, keyboard and screen-reader
 * correct (arrows, typeahead, Escape, focus returns to the chime).
 * The visible label is decorative beside the aria-label, which keeps
 * the full choice names for assistive tech.
 */
import { Check } from "lucide-react";
import type { SoundSetting } from "@/styles/sound-tokens";
import { Button } from "../button";
import { cx } from "../cx";
import { SoundBellIcon } from "../icons/sound-bell";
import { Menu, MenuContent, MenuItemIndicator, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../menu";
import { useSound } from "./provider";

export const SOUND_CHOICE_LABELS: Record<SoundSetting, string> = {
  off: "no sound.",
  sounds: "sound effects.",
  music: "sound and music.",
};

/** The short header label per setting (the full names stay in the menu). */
export const SOUND_SHORT_LABELS: Record<SoundSetting, string> = {
  off: "sound off.",
  sounds: "sound.",
  music: "music.",
};

const SOUND_CHOICES: SoundSetting[] = ["off", "sounds", "music"];

export function SoundToggle({
  className,
  showLabel = true,
}: {
  className?: string;
  /** The short "sound off." label beside the icon from sm up. The
   *  signed-in desktop bar has no room for it inside the column, so
   *  it shows the icon alone (with its sway hint). */
  showLabel?: boolean;
}) {
  const { play, setting, setSetting, hasExplicitSetting } = useSound();
  /* The one-time invitation: sway only before the first choice, ever. */
  const hint = setting === "off" && !hasExplicitSetting;

  const choose = (next: SoundSetting) => {
    if (next === setting) {
      return;
    }
    /* No force (sound#13): choosing coalesces like any other event
       instead of churning toggle bursts and music engines. */
    if (next === "off") {
      play("sound.off");
      setSetting("off");
    } else {
      setSetting(next);
      play("sound.on");
    }
  };

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="plain"
            className={cx(
              "min-h-11 shrink-0 gap-1.5 px-2 pointer-coarse:min-w-11",
              className,
            )}
            aria-label={`sound: ${SOUND_CHOICE_LABELS[setting]}`}
          >
            <span className={hint ? "inline-flex origin-top animate-sound-hint motion-reduce:animate-none" : "inline-flex"}>
              <SoundBellIcon muted={setting === "off"} music={setting === "music"} className="size-5" aria-hidden="true" />
            </span>
            <span className={showLabel ? "hidden sm:inline" : "hidden"} aria-hidden="true">
              {SOUND_SHORT_LABELS[setting]}
            </span>
          </Button>
        }
      />
      <MenuContent align="end" sideOffset={8} aria-label="sound">
        <MenuRadioGroup value={setting} onValueChange={(next) => choose(next as SoundSetting)}>
          {SOUND_CHOICES.map((choice) => (
            <MenuRadioItem key={choice} value={choice}>
              {/* Reserve the check slot on unchecked items so the label
                  column never stair-steps when the setting changes. */}
              {choice === setting ? (
                <MenuItemIndicator>
                  <Check className="size-4" strokeWidth={1.5} aria-hidden="true" />
                </MenuItemIndicator>
              ) : (
                <span className="size-4 shrink-0" aria-hidden="true" />
              )}
              {SOUND_CHOICE_LABELS[choice]}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}
