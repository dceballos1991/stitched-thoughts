/*
  Minimal AudioContext stand-in for tests (jsdom has none). Every node
  records its calls; nothing here tries to make sound. Not exported
  from the ui index and used by tests only.
*/
import { vi } from "vitest";

class FakeParam {
  value = 0;
  setValueAtTime = vi.fn();
  linearRampToValueAtTime = vi.fn();
  exponentialRampToValueAtTime = vi.fn();
  setTargetAtTime = vi.fn();
  cancelScheduledValues = vi.fn();
}

class FakeNode {
  gain = new FakeParam();
  frequency = new FakeParam();
  Q = new FakeParam();
  pan = new FakeParam();
  playbackRate = new FakeParam();
  detune = new FakeParam();
  delayTime = new FakeParam();
  onended: (() => void) | null = null;
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
  type = "sine";
  buffer: unknown = null;
  loop = false;
  connect = vi.fn(() => this);
  disconnect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
}

interface FakeBuffer {
  duration: number;
  length: number;
  sampleRate: number;
  numberOfChannels: number;
  getChannelData(index: number): Float32Array;
}

export class FakeAudioContext {
  static instances = 0;

  sampleRate = 44100;
  currentTime = 0;
  state: AudioContextState = "running";
  destination = new FakeNode();

  constructor() {
    FakeAudioContext.instances += 1;
  }

  createGain(): FakeNode {
    return new FakeNode();
  }
  createDynamicsCompressor(): FakeNode {
    return new FakeNode();
  }
  createConvolver(): FakeNode {
    return new FakeNode();
  }
  createBiquadFilter(): FakeNode {
    return new FakeNode();
  }
  createStereoPanner(): FakeNode {
    return new FakeNode();
  }
  createBufferSource(): FakeNode {
    return new FakeNode();
  }
  createOscillator(): FakeNode {
    return new FakeNode();
  }
  createDelay(): FakeNode {
    return new FakeNode();
  }
  createBuffer(channels: number, length: number, sampleRate: number): FakeBuffer {
    const data = new Map<number, Float32Array>();
    return {
      duration: length / sampleRate,
      length,
      sampleRate,
      numberOfChannels: channels,
      getChannelData(index: number): Float32Array {
        let channel = data.get(index);
        if (!channel) {
          channel = new Float32Array(length);
          data.set(index, channel);
        }
        return channel;
      },
    };
  }

  resume = vi.fn(async (): Promise<void> => {
    this.state = "running";
  });
  suspend = vi.fn(async (): Promise<void> => {
    this.state = "suspended";
  });
  close = vi.fn(async (): Promise<void> => {
    this.state = "closed";
  });
}

/** Install the fake as globalThis.AudioContext; returns a restore function. */
export function installFakeAudioContext(): () => void {
  const target = globalThis as Record<string, unknown>;
  const previous = target.AudioContext;
  FakeAudioContext.instances = 0;
  target.AudioContext = FakeAudioContext;
  return () => {
    if (previous === undefined) {
      delete target.AudioContext;
    } else {
      target.AudioContext = previous;
    }
  };
}
