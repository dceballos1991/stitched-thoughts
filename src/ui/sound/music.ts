export type MusicHandle = {
  stop(fadeMs?: number): void;
  duck(reason: "typing" | "sheet", active: boolean): void;
  event(name: "thread-knotted"): void;
  setHidden(hidden: boolean): void;
};

export function startMusic(ctx: AudioContext, out: AudioNode, room: AudioNode): MusicHandle {
  void ctx;
  void out;
  void room;
  return {
    stop() {},
    duck() {},
    event() {},
    setHidden() {},
  };
}
