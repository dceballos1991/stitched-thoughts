"use client";

// The timeline: Open / Knotted / Following, threads separated by space and a
// hairline. Signed out, a quiet three-line intro sits above the tabs.
import { useMemo } from "react";
import type { ReactNode } from "react";
import { followingFeed, knottedFeed, openFeed } from "@/domain/rules";
import type { ClientState, Thread } from "@/domain/types";
import { useStitched } from "@/data/provider";
import { Tabs, TabsIndicator, TabsList, TabsPanel, TabsTab } from "@/ui";
import { NewThreadButton } from "@/features/compose";
import { ThreadView } from "./thread-view";

function ThreadList({ threads }: { threads: Thread[] }): ReactNode {
  return (
    <div className="flex flex-col divide-y divide-rule">
      {threads.map((thread) => (
        <div key={thread.id} className="py-10 first:pt-4 last:pb-2">
          <ThreadView thread={thread} variant="card" />
        </div>
      ))}
    </div>
  );
}

function EmptyLine({ children }: { children: ReactNode }): ReactNode {
  return <p className="py-6 font-mono text-ui text-ink-soft">{children}</p>;
}

export function Feed(): React.ReactNode {
  const state = useStitched(
    (clientState: ClientState) => clientState,
  );
  const signedOut = state.me === null;

  const open = useMemo(() => openFeed(state), [state]);
  const knotted = useMemo(() => knottedFeed(state), [state]);
  const following = useMemo(() => followingFeed(state), [state]);

  return (
    <div>
      {signedOut ? (
        <div className="mb-10 flex flex-col gap-1">
          <p className="font-serif text-title text-ink-soft">A few words a day.</p>
          <p className="font-serif text-title text-ink-soft">Threads written by many hands.</p>
          <p className="font-serif text-title text-ink-soft">Tap a knot to see who wrote what.</p>
        </div>
      ) : null}

      <Tabs defaultValue="open">
        <TabsList aria-label="Threads">
          <TabsTab value="open">Open</TabsTab>
          <TabsTab value="knotted">Knotted</TabsTab>
          <TabsTab value="following">Following</TabsTab>
          <TabsIndicator />
        </TabsList>

        <TabsPanel value="open">
          {open.length > 0 ? (
            <ThreadList threads={open} />
          ) : (
            <div className="flex flex-col items-start gap-4">
              <EmptyLine>Nothing open right now. Start a thread.</EmptyLine>
              <NewThreadButton variant="inline" />
            </div>
          )}
        </TabsPanel>

        <TabsPanel value="knotted">
          {knotted.length > 0 ? (
            <ThreadList threads={knotted} />
          ) : (
            <EmptyLine>Nothing knotted yet.</EmptyLine>
          )}
        </TabsPanel>

        <TabsPanel value="following">
          {following.length > 0 ? (
            <ThreadList threads={following} />
          ) : (
            <EmptyLine>
              Follow a pen name from any stitch to see their threads here.
            </EmptyLine>
          )}
        </TabsPanel>
      </Tabs>
    </div>
  );
}
