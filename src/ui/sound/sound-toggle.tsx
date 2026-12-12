"use client";

/*
  The header sound control: one IconButton cycling
  off -> sounds -> sounds + music. The name and tooltip state both the
  current setting and the next one a press reaches, so the cycle is
  legible before it is pressed. Turning off plays its click before the
  engine mutes, so the last thing heard is the switch itself.
*/
import { Music2, Volume1, VolumeX } from "lucide-react";
import { nextSoundSetting, type SoundSetting } from "@/styles/sound-tokens";
import { IconButton } from "../button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../tooltip";
import { useSound } from "./provider";

const STATE_LABELS: Record<SoundSetting, string> = {
  off: "sound off",
  sounds: "sounds on",
  music: "sounds and music on",
};

export function SoundToggle({ className }: { className?: string }) {
  const { play, setting, setSetting } = useSound();

  const cycle = () => {
    const next = nextSoundSetting(setting);
    /* No force (sound#13): rapid cycling coalesces like any other event
       instead of churning toggle bursts and music engines. */
    if (next === "off") {
      play("sound.off");
      setSetting("off");
    } else {
      setSetting(next);
      play("sound.on");
    }
  };

  const label = `sound: ${STATE_LABELS[setting]}. press for ${STATE_LABELS[nextSoundSetting(setting)]}.`;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <IconButton variant="quiet" className={className} aria-label={label} onClick={cycle}>
            {setting === "off" ? (
              <VolumeX className="size-4" aria-hidden="true" />
            ) : setting === "sounds" ? (
              <Volume1 className="size-4" aria-hidden="true" />
            ) : (
              <Music2 className="size-4" aria-hidden="true" />
            )}
          </IconButton>
        }
      />
      <TooltipContent sideOffset={6}>{label}</TooltipContent>
    </Tooltip>
  );
}
