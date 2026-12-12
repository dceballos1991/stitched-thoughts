"use client";

/*
 * The header sound control (ui1): a bell button opening a small menu
 * of the three sound settings, the current one checked. Choosing
 * "no sound." plays its click first, so the last thing heard is the
 * switch itself; choosing a sound on sets it, then confirms. The
 * setting persists per account through the sound provider (default
 * off, D-18); the menu is the UI SDK menu, keyboard and screen-reader
 * correct (arrows, typeahead, Escape, focus returns to the bell).
 */
import { Check } from "lucide-react";
import type { SoundSetting } from "@/styles/sound-tokens";
import { IconButton } from "../button";
import { SoundBellIcon } from "../icons/sound-bell";
import { Menu, MenuContent, MenuItemIndicator, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../menu";
import { useSound } from "./provider";

export const SOUND_CHOICE_LABELS: Record<SoundSetting, string> = {
  off: "no sound.",
  sounds: "sound effects.",
  music: "sound and music.",
};

const SOUND_CHOICES: SoundSetting[] = ["off", "sounds", "music"];

export function SoundToggle({ className }: { className?: string }) {
  const { play, setting, setSetting } = useSound();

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
          <IconButton
            variant="quiet"
            className={`${className ?? ""} focus-visible:-outline-offset-2`}
            aria-label={`sound: ${SOUND_CHOICE_LABELS[setting]}`}
          >
            <SoundBellIcon muted={setting === "off"} music={setting === "music"} className="size-5" aria-hidden="true" />
          </IconButton>
        }
      />
      <MenuContent align="end" sideOffset={8} aria-label="sound">
        <MenuRadioGroup value={setting} onValueChange={(next) => choose(next as SoundSetting)}>
          {SOUND_CHOICES.map((choice) => (
            <MenuRadioItem key={choice} value={choice}>
              <MenuItemIndicator>
                <Check className="size-4" strokeWidth={1.5} aria-hidden="true" />
              </MenuItemIndicator>
              {SOUND_CHOICE_LABELS[choice]}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}
