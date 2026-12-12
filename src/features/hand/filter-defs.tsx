"use client";

// The one baked ink filter for every hand mark on the page: fixed-seed
// anisotropic turbulence displaces the outline, a whisper of blur softens
// it, and an alpha gamma keeps the edge crisp but fibrous. Defined once
// per page by whichever view mounts first; later views reuse it.

import { useEffect, useState, useSyncExternalStore } from "react";

export const HAND_MARK_FILTER_ID = "hand-mark-ink";

type OwnerToken = { id: number };

const listeners = new Set<() => void>();
const owners: OwnerToken[] = [];
let nextOwnerId = 1;

function notify() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function firstOwnerSnapshot(): OwnerToken | null {
  return owners[0] ?? null;
}

function serverSnapshot(): OwnerToken | null {
  return null;
}

export function HandMarkFilterDefs() {
  const [token] = useState<OwnerToken>(() => ({ id: nextOwnerId++ }));
  const firstOwner = useSyncExternalStore(subscribe, firstOwnerSnapshot, serverSnapshot);

  useEffect(() => {
    owners.push(token);
    notify();
    return () => {
      const at = owners.indexOf(token);
      if (at >= 0) owners.splice(at, 1);
      notify();
    };
  }, [token]);

  if (firstOwner !== token) return null;

  return (
    <svg aria-hidden="true" focusable="false" className="absolute h-0 w-0">
      <defs>
        <filter id={HAND_MARK_FILTER_ID} x="-6%" y="-14%" width="112%" height="128%" colorInterpolationFilters="sRGB">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.055 0.14"
            numOctaves={3}
            seed={7}
            stitchTiles="stitch"
            result="hand-mark-noise"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="hand-mark-noise"
            scale={1.7}
            xChannelSelector="R"
            yChannelSelector="G"
            result="hand-mark-disp"
          />
          <feGaussianBlur in="hand-mark-disp" stdDeviation={0.35} result="hand-mark-soft" />
          <feComponentTransfer in="hand-mark-soft">
            <feFuncA type="gamma" amplitude={1.15} exponent={1.5} offset={0} />
          </feComponentTransfer>
        </filter>
      </defs>
    </svg>
  );
}
