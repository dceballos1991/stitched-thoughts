import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StitchedProvider, useSignInGate } from "@/data/provider";
import { makeFakeStitchedClient } from "@/test/make-fake-client";
import type { StitchedClient } from "@/data/client";
import type { ClientState } from "@/domain/types";
import { StitchedError } from "@/data/errors";
import { Toaster } from "@/ui";
import { SignInDialog } from "./sign-in-dialog";

// The browser zone decides the W13 weekly default when no
// server country arrived, so pin it deterministically: the
// file default is a non-European zone (weekly pre-checked),
// and the W13 tests below stub a European one. A runtime
// process.env.TZ change does not reliably reach worker-thread
// Intl, hence the DateTimeFormat stub.
const REAL_INTL = globalThis.Intl;

function stubBrowserTimezone(timeZone: string) {
  const RealDateTimeFormat = REAL_INTL.DateTimeFormat;
  // The dialog calls Intl.DateTimeFormat() without `new`, which
  // the native constructor allows but an ES class stub rejects
  // (it would throw into the dialog's UTC fallback). A plain
  // function returning a patched instance serves both forms.
  function StubbedDateTimeFormat(
    this: unknown,
    ...args: ConstructorParameters<typeof RealDateTimeFormat>
  ) {
    const instance = new RealDateTimeFormat(...args);
    const resolvedOptions = instance.resolvedOptions.bind(instance);
    instance.resolvedOptions = () => ({ ...resolvedOptions(), timeZone });
    return instance;
  }
  Object.assign(StubbedDateTimeFormat, RealDateTimeFormat);
  vi.stubGlobal("Intl", { ...REAL_INTL, DateTimeFormat: StubbedDateTimeFormat });
}

afterEach(() => {
  cleanup();
  stubBrowserTimezone("America/New_York");
});

function stubMatchMedia(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
  }));
}

beforeAll(() => {
  stubBrowserTimezone("America/New_York");
  vi.stubGlobal(
    "ResizeObserver",
    class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class IntersectionObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    },
  );
  if (typeof Element.prototype.scrollIntoView !== "function") {
    Element.prototype.scrollIntoView = () => {};
  }
});

function makeClient(initialThreads: ClientState["threads"] = []) {
  // Plan 14b step 2: the shared fake harness (was a hand-rolled
  // client literal). The fake's signIn matches the sim skeleton
  // login these tests drive.
  const client = makeFakeStitchedClient({
    ready: true,
    me: null,
    threads: initialThreads,
    notifications: [],
    seed: "ferry",
    readLanguages: [],
    now: "2026-12-11T12:00:00",
  });
  const baseSignIn = client.signIn;
  client.signIn = vi.fn(
    async (input: { penName: string; letters?: { weekly: boolean; daily: boolean } }) => {
      await baseSignIn(input);
    },
  );
  return client;
}

function renderDialog(
  client: StitchedClient,
  onOpenChange: (open: boolean) => void,
  signupCountry: string | null = null,
) {
  return render(
    <StitchedProvider client={client} signupCountry={signupCountry}>
      <Toaster>
        <SignInDialog open onOpenChange={onOpenChange} />
      </Toaster>
    </StitchedProvider>,
  );
}

function beginButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "sign in", hidden: true }) as HTMLButtonElement;
}

function typePenName(value: string) {
  const input = screen.getByLabelText("pen name");
  fireEvent.change(input, { target: { value } });
  return input;
}

function blurPenName() {
  fireEvent.blur(screen.getByLabelText("pen name"));
}

describe("SignInDialog", () => {
  it("shows the quiet copy under the field", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    expect(
      await screen.findByText("3 to 20 characters. this is how named stitches are signed. you can always write anonymously."),
    ).toBeTruthy();
  });

  it("sim sign-in submits the letters boxes with the defaults", async () => {
    stubMatchMedia(false);
    const client = makeClient();
    const user = userEvent.setup();
    renderDialog(client, () => {});
    await screen.findByLabelText("pen name");
    expect(
      (
        screen.getByRole("checkbox", { name: "a weekly letter.", hidden: true }) as HTMLElement
      ).getAttribute("aria-checked"),
    ).toBe("true");
    typePenName("moth light");
    await user.click(beginButton());
    await waitFor(() =>
      expect(client.signIn).toHaveBeenCalledWith({
        penName: "moth light",
        letters: { weekly: true, daily: false },
      }),
    );
    expect(await client.getEmailPreferences?.()).toMatchObject({
      lineCadence: "weekly",
    });
  });

  // W13: with no country header (sim/local), the browser
  // timezone decides the weekly default — a European zone
  // starts it unchecked.
  it("sim sign-in in a European timezone starts weekly unchecked", async () => {
    stubBrowserTimezone("Europe/Berlin");
    stubMatchMedia(false);
    const client = makeClient();
    const user = userEvent.setup();
    renderDialog(client, () => {});
    await screen.findByLabelText("pen name");
    expect(
      (
        screen.getByRole("checkbox", { name: "a weekly letter.", hidden: true }) as HTMLElement
      ).getAttribute("aria-checked"),
    ).toBe("false");
    typePenName("moth light");
    await user.click(beginButton());
    await waitFor(() =>
      expect(client.signIn).toHaveBeenCalledWith({
        penName: "moth light",
        letters: { weekly: false, daily: false },
      }),
    );
    expect(await client.getEmailPreferences?.()).toMatchObject({
      lineCadence: "off",
    });
  });

  // W13: a server country decides over the browser timezone.
  it("sim sign-in with an EU server country starts weekly unchecked", async () => {
    stubMatchMedia(false);
    const client = makeClient();
    renderDialog(client, () => {}, "DE");
    await screen.findByLabelText("pen name");
    expect(
      (
        screen.getByRole("checkbox", { name: "a weekly letter.", hidden: true }) as HTMLElement
      ).getAttribute("aria-checked"),
    ).toBe("false");
    expect(
      (
        screen.getByRole("checkbox", { name: "a daily line.", hidden: true }) as HTMLElement
      ).getAttribute("aria-checked"),
    ).toBe("false");
  });

  it("rejects a pen name shorter than 3 characters, only after blur", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    await screen.findByLabelText("pen name");
    typePenName("a");
    expect(screen.queryByText("at least 3 characters.")).toBeNull();
    typePenName("ab");
    expect(screen.queryByText("at least 3 characters.")).toBeNull();
    blurPenName();
    const error = await screen.findByText("at least 3 characters.");
    expect(beginButton().disabled).toBe(true);
    const input = screen.getByLabelText("pen name");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")?.split(" ")).toContain(error.id);
  });

  it("rejects a pen name longer than 20 characters after blur", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    await screen.findByLabelText("pen name");
    typePenName("abcdefghijklmnopqrstu");
    expect(screen.queryByText("at most 20 characters.")).toBeNull();
    blurPenName();
    expect(await screen.findByText("at most 20 characters.")).toBeTruthy();
    expect(beginButton().disabled).toBe(true);
  });

  it("rejects characters outside letters, numbers, space, dot, underscore, and hyphen after blur", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    await screen.findByLabelText("pen name");
    typePenName("bad!!");
    blurPenName();
    expect(
      await screen.findByText("letters, numbers, space, dot, underscore, or hyphen only."),
    ).toBeTruthy();
    expect(beginButton().disabled).toBe(true);
  });

  it("rejects a pen name of pure punctuation after blur", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    await screen.findByLabelText("pen name");
    typePenName("...");
    blurPenName();
    expect(
      await screen.findByText("letters, numbers, space, dot, underscore, or hyphen only."),
    ).toBeTruthy();
    expect(beginButton().disabled).toBe(true);
  });

  it("maps a client failure to copy wired to the input, never the raw message", async () => {
    stubMatchMedia(false);
    const client = makeClient();
    client.signIn = vi.fn(async () => {
      throw new StitchedError("invalid-pen-name", "raw backend prose");
    });
    renderDialog(client, () => {});
    const user = userEvent.setup();
    await screen.findByLabelText("pen name");
    typePenName("late_ferry");
    await user.click(beginButton());
    const error = await screen.findByText("that pen name does not work. try another.");
    expect(screen.queryByText("raw backend prose")).toBeNull();
    const input = screen.getByLabelText("pen name");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")?.split(" ")).toContain(error.id);
  });

  it("signs in with a valid pen name, closes, and welcomes the writer", async () => {
    stubMatchMedia(false);
    const client = makeClient();
    const onOpenChange = vi.fn();
    renderDialog(client, onOpenChange);
    const user = userEvent.setup();
    await screen.findByLabelText("pen name");
    typePenName("late_ferry");
    expect(screen.queryByText("at least 3 characters.")).toBeNull();
    expect(beginButton().disabled).toBe(false);

    await user.click(beginButton());
    await waitFor(() => expect(client.signIn).toHaveBeenCalledWith({ penName: "late_ferry", letters: { weekly: true, daily: false } }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(await screen.findByText("welcome, late_ferry.")).toBeTruthy();
  });

  it("names a reserved pen name after blur, while typing continues", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    await screen.findByLabelText("pen name");
    typePenName("admin");
    expect(screen.queryByText("that name is reserved. try another.")).toBeNull();
    blurPenName();
    expect(await screen.findByText("that name is reserved. try another.")).toBeTruthy();
    expect(beginButton().disabled).toBe(true);
    typePenName("adminx");
    expect(screen.queryByText("that name is reserved. try another.")).toBeNull();
    expect(beginButton().disabled).toBe(false);
  });

  it("names a profane pen name after blur", async () => {
    stubMatchMedia(false);
    renderDialog(makeClient(), () => {});
    await screen.findByLabelText("pen name");
    typePenName("fuckyou99");
    blurPenName();
    expect(await screen.findByText("that name is not allowed. try another.")).toBeTruthy();
    expect(beginButton().disabled).toBe(true);
  });

  it("names a taken pen name, case and lookalikes included", async () => {
    stubMatchMedia(false);
    const client = makeClient([
      {
        id: "t1",
        form: "fragment",
        title: null,
        seed: null,
        tags: [],
        lang: "en",
        dailyLineId: null,
        dailyLineHead: null,
        createdAt: "2026-12-11T10:00:00",
        knottedAt: null,
        keptByMe: false,
        stitches: [
          {
            id: "s1",
            threadId: "t1",
            parentStitchId: null,
            hand: "h1",
            signature: "named",
            penName: "marrow",
            isMine: false,
            text: "a quiet stitch",
            createdAt: "2026-12-11T10:00:00",
          },
        ],
        strands: [{ endStitchId: "s1", length: 1, knotted: false }],
      },
    ]);
    renderDialog(client, () => {});
    await screen.findByLabelText("pen name");
    typePenName("MARROW");
    blurPenName();
    expect(await screen.findByText("that pen name is taken. try another.")).toBeTruthy();
    expect(beginButton().disabled).toBe(true);
    typePenName("m\u0430rrow");
    expect(await screen.findByText("that pen name is taken. try another.")).toBeTruthy();
    expect(beginButton().disabled).toBe(true);
  });

  it("accepts a decomposed-accent name and signs in with its NFC form", async () => {
    stubMatchMedia(false);
    const client = makeClient();
    const onOpenChange = vi.fn();
    renderDialog(client, onOpenChange);
    const user = userEvent.setup();
    await screen.findByLabelText("pen name");
    typePenName("rene\u0301e");
    blurPenName();
    expect(screen.queryByText("letters, numbers, space, dot, underscore, or hyphen only.")).toBeNull();
    expect(beginButton().disabled).toBe(false);
    await user.click(beginButton());
    await waitFor(() => expect(client.signIn).toHaveBeenCalledWith({ penName: "ren\u00E9e", letters: { weekly: true, daily: false } }));
  });

  it("uses a drawer on narrow screens", async () => {
    stubMatchMedia(true);
    renderDialog(makeClient(), () => {});
    expect(await screen.findByText("choose a pen name")).toBeTruthy();
    expect(await screen.findByLabelText("pen name")).toBeTruthy();
  });
});

describe("SignInDialog (http mode, plan 14b)", () => {
  function renderHttpDialog(
    client: ReturnType<typeof makeClient>,
    onOpenChange: (open: boolean) => void,
    signupCountry: string | null = null,
  ) {
    return render(
      <StitchedProvider client={client} mode="http" signupCountry={signupCountry}>
        <Toaster>
          <SignInDialog open onOpenChange={onOpenChange} />
        </Toaster>
      </StitchedProvider>,
    );
  }

  it("email step sends a magic link, then shows the sent state", async () => {
    stubMatchMedia(false);
    const client = makeClient();
    client.requestMagicLink = vi.fn(async () => {});
    const user = userEvent.setup();
    renderHttpDialog(client, () => {});

    const email = await screen.findByLabelText("email");
    fireEvent.change(email, { target: { value: "wren@example.com" } });
    await user.click(screen.getByRole("button", { name: "send a sign-in link", hidden: true }));
    await waitFor(() =>
      expect(client.requestMagicLink).toHaveBeenCalledWith({
        email: "wren@example.com",
        turnstileToken: "",
      }),
    );
    expect(await screen.findByText(/check your email/)).toBeTruthy();
    expect(screen.getByText(/lasts five minutes/)).toBeTruthy();
  });

  it("claim step gates submit on the 16+ attestation and claims with literal true", async () => {
    stubMatchMedia(false);
    const client = makeClient();
    client.claimPenName = vi.fn(async () => {});
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderHttpDialog(client, onOpenChange);

    fireEvent.click(screen.getByRole("button", { name: "i already have a link", hidden: true }));
    const name = await screen.findByLabelText("pen name");
    fireEvent.change(name, { target: { value: "moth light" } });
    const claim = screen.getByRole("button", { name: "claim your pen name", hidden: true });
    expect((claim as HTMLButtonElement).disabled).toBe(true);

    await user.click(screen.getByRole("checkbox", { name: "I am 16 or older.", hidden: true }));
    expect((claim as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("writers here are 16 or older.")).toBeTruthy();

    await user.click(screen.getByRole("checkbox", { name: "accept the terms", hidden: true }));
    expect((claim as HTMLButtonElement).disabled).toBe(false);

    await user.click(claim);
    await waitFor(() =>
      expect(client.claimPenName).toHaveBeenCalledWith(
        expect.objectContaining({
          penName: "moth light",
          acceptTerms: true,
          ageAttestation: true,
          // G1 amended 2026-12-12: claim with defaults submits the
          // pre-checked weekly box. W13: with no server country
          // the verdict is the browser timezone (America/New_York
          // here), stamped for the ledger.
          letters: { weekly: true, daily: false },
          region: { defaultChecked: true, regionBasis: "timezone" },
        }),
      ),
    );
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("unticking weekly at claim submits neither box", async () => {
    stubMatchMedia(false);
    const client = makeClient();
    client.claimPenName = vi.fn(async () => {});
    const user = userEvent.setup();
    renderHttpDialog(client, () => {});

    fireEvent.click(screen.getByRole("button", { name: "i already have a link", hidden: true }));
    const name = await screen.findByLabelText("pen name");
    fireEvent.change(name, { target: { value: "moth" } });
    await user.click(screen.getByRole("checkbox", { name: "a weekly letter.", hidden: true }));
    await user.click(screen.getByRole("checkbox", { name: "I am 16 or older.", hidden: true }));
    await user.click(screen.getByRole("checkbox", { name: "accept the terms", hidden: true }));
    await user.click(screen.getByRole("button", { name: "claim your pen name", hidden: true }));

    await waitFor(() =>
      expect(client.claimPenName).toHaveBeenCalledWith(
        expect.objectContaining({ letters: { weekly: false, daily: false } }),
      ),
    );
  });

  it("ticking daily at claim submits both boxes", async () => {
    stubMatchMedia(false);
    const client = makeClient();
    client.claimPenName = vi.fn(async () => {});
    const user = userEvent.setup();
    renderHttpDialog(client, () => {});

    fireEvent.click(screen.getByRole("button", { name: "i already have a link", hidden: true }));
    const name = await screen.findByLabelText("pen name");
    fireEvent.change(name, { target: { value: "moth" } });
    await user.click(screen.getByRole("checkbox", { name: "a daily line.", hidden: true }));
    await user.click(screen.getByRole("checkbox", { name: "I am 16 or older.", hidden: true }));
    await user.click(screen.getByRole("checkbox", { name: "accept the terms", hidden: true }));
    await user.click(screen.getByRole("button", { name: "claim your pen name", hidden: true }));

    await waitFor(() =>
      expect(client.claimPenName).toHaveBeenCalledWith(
        expect.objectContaining({ letters: { weekly: true, daily: true } }),
      ),
    );
  });

  // W13: an EU server country starts weekly unchecked even in a
  // non-European browser zone; ticking it submits weekly with
  // the ip verdict defaultChecked:false for the ledger.
  it("EU claim starts weekly unchecked and stamps the ip verdict", async () => {
    stubMatchMedia(false);
    const client = makeClient();
    client.claimPenName = vi.fn(async () => {});
    const user = userEvent.setup();
    renderHttpDialog(client, () => {}, "DE");

    fireEvent.click(screen.getByRole("button", { name: "i already have a link", hidden: true }));
    const name = await screen.findByLabelText("pen name");
    fireEvent.change(name, { target: { value: "moth" } });
    expect(
      (
        screen.getByRole("checkbox", { name: "a weekly letter.", hidden: true }) as HTMLElement
      ).getAttribute("aria-checked"),
    ).toBe("false");

    await user.click(screen.getByRole("checkbox", { name: "a weekly letter.", hidden: true }));
    await user.click(screen.getByRole("checkbox", { name: "I am 16 or older.", hidden: true }));
    await user.click(screen.getByRole("checkbox", { name: "accept the terms", hidden: true }));
    await user.click(screen.getByRole("button", { name: "claim your pen name", hidden: true }));

    await waitFor(() =>
      expect(client.claimPenName).toHaveBeenCalledWith(
        expect.objectContaining({
          letters: { weekly: true, daily: false },
          region: { defaultChecked: false, regionBasis: "ip" },
        }),
      ),
    );
  });

  it("claim failures render generic copy with no taken/free oracle", async () => {
    stubMatchMedia(false);
    const client = makeClient();
    client.claimPenName = vi.fn(async () => {
      throw new StitchedError("invalid-pen-name");
    });
    const user = userEvent.setup();
    renderHttpDialog(client, () => {});

    fireEvent.click(screen.getByRole("button", { name: "i already have a link", hidden: true }));
    const name = await screen.findByLabelText("pen name");
    fireEvent.change(name, { target: { value: "moth" } });
    await user.click(screen.getByRole("checkbox", { name: "I am 16 or older.", hidden: true }));
    await user.click(screen.getByRole("checkbox", { name: "accept the terms", hidden: true }));
    await user.click(screen.getByRole("button", { name: "claim your pen name", hidden: true }));

    expect(await screen.findByText("that pen name does not work. try another.")).toBeTruthy();
    expect(screen.queryByText(/taken/)).toBeNull();
  });

  it("the registered opener resolves claimed at claim success", async () => {
    stubMatchMedia(false);
    const client = makeClient();
    client.claimPenName = vi.fn(async () => {});
    const user = userEvent.setup();

    function Harness() {
      const gate = useSignInGate();
      const [outcome, setOutcome] = useState<string>("pending");
      return (
        <div>
          <button
            type="button"
            onClick={() => {
              void gate.requestSignIn().then(setOutcome);
            }}
          >
            publish
          </button>
          <span>{outcome}</span>
          <SignInDialog open={false} onOpenChange={() => {}} />
        </div>
      );
    }
    render(
      <StitchedProvider client={client} mode="http">
        <Toaster>
          <Harness />
        </Toaster>
      </StitchedProvider>,
    );

    await user.click(screen.getByRole("button", { name: "publish" }));
    fireEvent.click(screen.getByRole("button", { name: "i already have a link", hidden: true }));
    const name = await screen.findByLabelText("pen name");
    fireEvent.change(name, { target: { value: "wren" } });
    await user.click(screen.getByRole("checkbox", { name: "I am 16 or older.", hidden: true }));
    await user.click(screen.getByRole("checkbox", { name: "accept the terms", hidden: true }));
    await user.click(screen.getByRole("button", { name: "claim your pen name", hidden: true }));

    expect(await screen.findByText("claimed")).toBeTruthy();
  });
});
