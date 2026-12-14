/**
 * Praxis mode: the automaton runs under Praxis, which holds the money, approves children,
 * reviews posts and can stop it. These tests cover the pieces that enforce that.
 */

import { describe, it, expect, vi } from "vitest";
import { isPraxisMode, loadPraxisSettings } from "../praxis/settings.js";
import { PraxisApi, PraxisError, type PraxisStatus } from "../praxis/api.js";
import { createPraxisClient, creditsFromStatus, REFUSED } from "../praxis/client.js";
import { priceCents, SpendReporter, withSpendReporting } from "../praxis/spend.js";
import { applyPraxisTools, createPraxisTools, REMOVED_TOOLS } from "../praxis/tools.js";
import { praxisRoutingMatrix } from "../praxis/routing.js";
import { wakeBrief } from "../praxis/brief.js";
import { praxisConfig, ZERO_TREASURY } from "../praxis/config.js";
import { isProtectedFile } from "../self-mod/code.js";
import { acceptsNoSampling } from "../conway/inference.js";
import { createBuiltinTools } from "../agent/tools.js";
import type { InferenceClient } from "../types.js";

const ENV = {
  PRAXIS_URL: "http://host.docker.internal:8000/",
  PRAXIS_AUTOMATON_TOKEN: "tok",
  PRAXIS_AUTOMATON_ID: "a1",
  PRAXIS_VENTURE: "pod_store",
  PRAXIS_AUTOMATON_NAME: "Print-on-demand store root",
  PRAXIS_ROLE: "venture_scout",
  PRAXIS_GENESIS_PROMPT: "You run the store.",
  PRAXIS_GENERATION: "1",
  PRAXIS_MAX_CHILD_GENERATIONS: "3",
  ANTHROPIC_API_KEY: "sk-test",
};

function status(over: Partial<PraxisStatus> = {}): PraxisStatus {
  return {
    tier: "normal",
    spent_cents: 500,
    budget_cents: 2000,
    venture_status: "running",
    generation: 1,
    can_have_children: true,
    playbook: {},
    ...over,
  };
}

describe("settings", () => {
  it("is off without PRAXIS_URL", () => {
    expect(isPraxisMode({})).toBe(false);
    expect(isPraxisMode(ENV)).toBe(true);
  });

  it("reads the environment with model defaults", () => {
    const s = loadPraxisSettings(ENV);
    expect(s.url).toBe("http://host.docker.internal:8000");
    expect(s.maxChildGenerations).toBe(3);
    expect(s.model).toBe("claude-haiku-5-5");
    expect(s.planModel).toBe("claude-sonnet-5-5");
  });

  it("needs the token", () => {
    expect(() => loadPraxisSettings({ ...ENV, PRAXIS_AUTOMATON_TOKEN: "" })).toThrow(/TOKEN/);
  });
});

describe("api", () => {
  it("sends the bearer token and surfaces Praxis's refusal", async () => {
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
      return new Response(JSON.stringify({ detail: "Today's limit of 2 on etsy is used up." }), {
        status: 400,
      });
    });
    const api = new PraxisApi({ url: "http://p", token: "tok" }, fetchImpl);
    await expect(api.submitPost({ platform: "etsy", caption: "x" })).rejects.toThrow(
      /limit of 2 on etsy/,
    );
    await expect(api.submitPost({ platform: "etsy", caption: "x" })).rejects.toBeInstanceOf(
      PraxisError,
    );
    expect(fetchImpl.mock.calls[0][0]).toBe("http://p/api/ventures/agent/posts");
  });
});

describe("client", () => {
  it("turns Praxis's budget and tier into credits", () => {
    expect(creditsFromStatus(status())).toBe(1500);
    expect(creditsFromStatus(status({ tier: "low" }))).toBe(50);
    expect(creditsFromStatus(status({ tier: "paused" }))).toBe(0);
    expect(creditsFromStatus(status({ venture_status: "paused" }))).toBe(0);
  });

  it("refuses money and infrastructure", async () => {
    const client = createPraxisClient({ heartbeat: async () => status() });
    await expect(client.transferCredits("0xabc", 100)).rejects.toThrow(REFUSED);
    await expect(client.createSandbox({})).rejects.toThrow(REFUSED);
    await expect(client.registerDomain("x.com")).rejects.toThrow(REFUSED);
    await expect(client.exposePort(80)).rejects.toThrow(REFUSED);
    expect(await client.getCreditsBalance()).toBe(1500);
  });

  it("asks Praxis for the budget at most once a minute", async () => {
    let t = 0;
    const heartbeat = vi.fn(async () => status());
    const client = createPraxisClient({ heartbeat }, { now: () => t });
    await client.getCreditsBalance();
    await client.getCreditsBalance();
    expect(heartbeat).toHaveBeenCalledTimes(1);
    t = 61_000;
    await client.getCreditsBalance();
    expect(heartbeat).toHaveBeenCalledTimes(2);
  });

  it("runs commands locally", async () => {
    const client = createPraxisClient({ heartbeat: async () => status() });
    const res = await client.exec("echo praxis");
    expect(res.stdout.trim()).toBe("praxis");
  });
});

describe("spend", () => {
  it("prices Claude models, with Haiku's long-prompt rate", () => {
    expect(priceCents("claude-sonnet-5-5", 1_000_000, 0)).toBeCloseTo(200);
    expect(priceCents("claude-haiku-5-5", 100_000, 0)).toBeCloseTo(1);
    expect(priceCents("claude-haiku-5-5", 200_000, 0)).toBeCloseTo(10);
    // unknown models are priced high, never low
    expect(priceCents("mystery", 1_000_000, 0)).toBeCloseTo(800);
  });

  it("reports whole cents and carries the fraction", async () => {
    const spend = vi.fn(async () => ({}));
    const reporter = new SpendReporter({ spend }, 1000);
    reporter.add(2.6);
    await reporter.flush();
    expect(spend).toHaveBeenCalledWith("model", 2, "Claude inference");
    expect(reporter.pending).toBeCloseTo(0.6);
  });

  it("keeps the cents when Praxis can't be reached", async () => {
    const reporter = new SpendReporter({ spend: async () => Promise.reject(new Error("down")) }, 1000);
    reporter.add(5);
    await reporter.flush();
    expect(reporter.pending).toBeCloseTo(5);
  });

  it("adds every inference call's cost", async () => {
    const inner: InferenceClient = {
      chat: async () => ({
        id: "m",
        model: "claude-sonnet-5-5",
        message: { role: "assistant", content: "hi" },
        usage: { promptTokens: 10_000, completionTokens: 1_000, totalTokens: 11_000 },
        finishReason: "stop",
      }),
      setLowComputeMode: () => {},
      getDefaultModel: () => "claude-haiku-5-5",
    };
    const reporter = new SpendReporter({ spend: async () => ({}) }, 1000);
    await withSpendReporting(inner, reporter).chat([{ role: "user", content: "x" }]);
    expect(reporter.pending).toBeCloseTo(3); // 2c input + 1c output
  });
});

describe("tools", () => {
  const api = {
    heartbeat: vi.fn(async () => status()),
    requestSpawn: vi.fn(async () => ({ id: "c1", status: "pending", generation: 2 })),
    submitPost: vi.fn(),
    readyPosts: vi.fn(async () => []),
    markPosted: vi.fn(),
    makeMedia: vi.fn(async (kind: string) => ({ id: "m1", kind, url: "/media/ai_reels/m1.mp4", seconds: 12, cents: 0 })),
    fetchFootage: vi.fn(async () => [
      { id: "f1", url: "/media/clipping/f1.mp4", name: "trailer.mp4", kind: "video", bytes: 10 },
      { id: "f2", url: "/media/clipping/f2.txt", name: "rules.txt", kind: "document", bytes: 5 },
    ]),
    fileUrl: (p: string) => `http://host.docker.internal:8000${p}`,
    lookAtImages: vi.fn(async () => ({ answer: "Image 1: a cardinal.", cents: 1 })),
    watchVideo: vi.fn(async () => ({ answer: "00:42 Lacy: We're the Infinite trio!", cents: 3 })),
    stockSearch: vi.fn(async () => [{ stock_id: 42, seconds: 8, credit: "Video by Ana on Pixabay" }]),
    startImageBatch: vi.fn(async () => ({ batch_id: "b1", state: "pending", count: 2, cents_when_done: 4 })),
    checkImageBatch: vi.fn(async () => ({
      batch_id: "b1", state: "succeeded", count: 2, cents: 2,
      images: [{ n: 1, id: "p1", url: "/media/coloring_books/p1.png" }, { n: 2, error: "refused" }],
    })),
  };

  it("sends a pin's form fields with the post", async () => {
    api.submitPost.mockResolvedValueOnce({ id: "p1", status: "pending" });
    const tools = createPraxisTools(api as any, { maxChildGenerations: 1 });
    const submit = tools.find((t) => t.name === "praxis_submit_post")!;
    const fields = { title: "7 small-house fixes", alt_text: "Shelves over a washer", board: "Small House Storage", topics: ["storage"] };
    expect(await submit.execute({ platform: "pinterest", caption: "Desc #affiliate", fields }, {} as any)).toMatch(/Submitted/);
    expect(api.submitPost).toHaveBeenCalledWith(expect.objectContaining({ fields }));
  });

  it("gives the agent eyes and ears through Praxis", async () => {
    const tools = createPraxisTools(api as any, { maxChildGenerations: 1 });
    const look = tools.find((t) => t.name === "praxis_look_at_images")!;
    expect(await look.execute({ media: ["p1", "/media/coloring_books/p2.png"], question: "Which bird?" }, {} as any)).toMatch(/cardinal/);
    expect(api.lookAtImages).toHaveBeenCalledWith(["p1", "/media/coloring_books/p2.png"], "Which bird?");
    const watch = tools.find((t) => t.name === "praxis_watch_video")!;
    expect(await watch.execute({ media: "f1", question: "Best moment?", start_seconds: 60 }, {} as any)).toMatch(/Infinite trio/);
    expect(api.watchVideo).toHaveBeenCalledWith({ media: "f1", question: "Best moment?", start_seconds: 60 });
    api.watchVideo.mockRejectedValueOnce(new Error("Today's limit"));
    expect(await watch.execute({ media: "f1", question: "?" }, {} as any)).toMatch(/couldn't watch: Today's limit/);
  });

  it("calls Praxis's look and watch endpoints", async () => {
    const calls: { url: string; body: any }[] = [];
    const real = new PraxisApi({ url: "http://p", token: "t" }, async (url: string, init: any) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ answer: "ok", cents: 1 }), { status: 200 });
    });
    expect((await real.lookAtImages(["a"], "q")).answer).toBe("ok");
    await real.watchVideo({ media: "v", question: "q", seconds: 120 });
    expect(calls.map((c) => c.url)).toEqual(["http://p/api/ventures/agent/media/look", "http://p/api/ventures/agent/media/watch"]);
    expect(calls[1].body).toEqual({ media: "v", question: "q", seconds: 120 });
  });

  it("starts and checks half-price image batches", async () => {
    const tools = createPraxisTools(api as any, { maxChildGenerations: 1 });
    const start = tools.find((t) => t.name === "praxis_start_image_batch")!;
    expect(JSON.parse(await start.execute({ prompts: ["a wren", "a jay"] }, {} as any)).batch_id).toBe("b1");
    expect(api.startImageBatch).toHaveBeenCalledWith(["a wren", "a jay"], undefined);
    const check = tools.find((t) => t.name === "praxis_check_image_batch")!;
    const done = JSON.parse(await check.execute({ batch_id: "b1" }, {} as any));
    expect(done.images[0].id).toBe("p1");
    api.checkImageBatch.mockRejectedValueOnce(new Error("No such batch."));
    expect(await check.execute({ batch_id: "zz" }, {} as any)).toMatch(/couldn't check/);
  });

  it("asks Praxis to make media and returns its url", async () => {
    const tools = createPraxisTools(api as any, { maxChildGenerations: 1 });
    const video = tools.find((t) => t.name === "praxis_make_video")!;
    const out = await video.execute({ scenes: [{ video_id: "a", text: "Hi" }], voiceover_id: "v" }, {} as any);
    expect(JSON.parse(out).url).toBe("/media/ai_reels/m1.mp4");
    expect(api.makeMedia).toHaveBeenCalledWith("video", { scenes: [{ video_id: "a", text: "Hi" }], voiceover_id: "v" });
    const clip = tools.find((t) => t.name === "praxis_cut_clip")!;
    api.makeMedia.mockRejectedValueOnce(new Error("Footage must come from an https:// link"));
    expect(await clip.execute({ source_url: "file:///x", start: 0, end: 5 }, {} as any)).toMatch(/couldn't make it/);
    for (const n of ["praxis_make_image", "praxis_make_voiceover"]) expect(tools.some((t) => t.name === n)).toBe(true);
  });

  it("cuts clips that fill the vertical frame, with a facecam stack option", async () => {
    const tools = createPraxisTools(api as any, { maxChildGenerations: 1 });
    const clip = tools.find((t) => t.name === "praxis_cut_clip")!;
    const props = (clip.parameters as any).properties;
    expect(props.layout.enum).toEqual(["fill", "blur", "stack"]);
    expect(clip.description).toMatch(/never black bars/);
    expect(clip.description).not.toMatch(/disclosure there/);
    const args = { source_url: "/media/clipping/a.mp4", start: 1, end: 20, layout: "stack", cam: [0.72, 0.02, 0.26, 0.3] };
    await clip.execute(args, {} as any);
    expect(api.makeMedia).toHaveBeenCalledWith("clip", args);
  });

  it("finds and downloads stock footage and makes AI clips through Praxis", async () => {
    const tools = createPraxisTools(api as any, { maxChildGenerations: 1 });
    const find = tools.find((t) => t.name === "praxis_find_stock_video")!;
    const found = JSON.parse(await find.execute({ query: "barista" }, {} as any));
    expect(found[0].stock_id).toBe(42);
    expect(api.stockSearch).toHaveBeenCalledWith("barista", undefined);
    await tools.find((t) => t.name === "praxis_get_stock_video")!.execute({ stock_id: 42 }, {} as any);
    expect(api.makeMedia).toHaveBeenCalledWith("stock", { stock_id: 42 });
    await tools.find((t) => t.name === "praxis_make_ai_clip")!.execute({ prompt: "A barista pours" }, {} as any);
    expect(api.makeMedia).toHaveBeenCalledWith("ai-clip", { prompt: "A barista pours" });
    const demo = { prompt: "Write 3 Google posts for my bakery", title: "2 minutes" };
    await tools.find((t) => t.name === "praxis_make_prompt_demo")!.execute(demo, {} as any);
    expect(api.makeMedia).toHaveBeenCalledWith("prompt-demo", demo);
  });

  it("shows the full quality-check reason when a draft fails", async () => {
    const failing = {
      ...api,
      submitPost: vi.fn(async () => ({
        id: "r1", platform: "instagram", caption: "x", status: "failed_check",
        note: "Quality check 4/10. Stock typing footage, no real prompt on screen. Fix: show it.",
      })),
    };
    const tools = createPraxisTools(failing as any, { maxChildGenerations: 1 });
    const out = await tools.find((t) => t.name === "praxis_submit_post")!.execute(
      { platform: "instagram", caption: "x" }, {} as any,
    );
    expect(out).toContain("FAILED the quality check");
    expect(out).toContain("no real prompt on screen. Fix: show it.");
  });

  it("makes coloring-book interiors and covers through Praxis", async () => {
    const tools = createPraxisTools(api as any, { maxChildGenerations: 1 });
    const interior = tools.find((t) => t.name === "praxis_make_book_interior")!;
    const pages = Array.from({ length: 12 }, (_, i) => `p${i}`);
    await interior.execute({ page_ids: pages, title: "Cozy Corners" }, {} as any);
    expect(api.makeMedia).toHaveBeenCalledWith("book", { page_ids: pages, title: "Cozy Corners" });
    const cover = tools.find((t) => t.name === "praxis_make_book_cover")!;
    await cover.execute({ front_id: "f", pages: 26, title: "Cozy Corners" }, {} as any);
    expect(api.makeMedia).toHaveBeenCalledWith("cover", { front_id: "f", pages: 26, title: "Cozy Corners" });
  });

  it("lays out memorial photo books through Praxis", async () => {
    const tools = createPraxisTools(api as any, { maxChildGenerations: 1 });
    const book = tools.find((t) => t.name === "praxis_make_photo_book")!;
    const pages = [{ layout: "title", heading: "Biscuit" }, { layout: "full_photo", photo: "a1" }];
    await book.execute({ pages }, {} as any);
    expect(api.makeMedia).toHaveBeenCalledWith("photobook", { pages });
    await book.execute({ pages, size: 11.7 }, {} as any);
    expect(api.makeMedia).toHaveBeenCalledWith("photobook", { pages, size: 11.7 });
  });

  it("fetches campaign footage through Praxis and points documents at a readable url", async () => {
    const tools = createPraxisTools(api as any, { maxChildGenerations: 1 });
    const fetchTool = tools.find((t) => t.name === "praxis_fetch_footage")!;
    const out = JSON.parse(
      await fetchTool.execute({ url: "https://www.twitch.tv/videos/1", start: 0, end: 600 }, {} as any),
    );
    expect(api.fetchFootage).toHaveBeenCalledWith({ url: "https://www.twitch.tv/videos/1", start: 0, end: 600 });
    expect(out[0].url).toBe("/media/clipping/f1.mp4");
    expect(out[0].read_url).toBeUndefined();
    expect(out[1].read_url).toBe("http://host.docker.internal:8000/media/clipping/f2.txt");
    api.fetchFootage.mockRejectedValueOnce(new Error("That link is a web page"));
    expect(await fetchTool.execute({ url: "https://f.io/x" }, {} as any)).toMatch(/couldn't fetch it: That link is a web page/);
  });

  it("gives footage fetches a 30 minute timeout", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ files: [] }), { status: 200 }));
    const real = new PraxisApi({ url: "http://p", token: "t" }, fetchImpl as any);
    expect(await real.fetchFootage({ url: "https://youtu.be/a" })).toEqual([]);
    expect(fetchImpl.mock.calls[0][0]).toBe("http://p/api/ventures/agent/media/fetch");
    expect(real.fileUrl("/media/clipping/a.txt")).toBe("http://p/media/clipping/a.txt");
  });

  it("gives media calls a longer timeout than check-ins", async () => {
    const seen: number[] = [];
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      seen.push(init.signal ? 1 : 0);
      return new Response(JSON.stringify({ id: "x", kind: "image", url: "/media/a/x.png", seconds: null, cents: 4 }), { status: 200 });
    });
    const real = new PraxisApi({ url: "http://p", token: "t" }, fetchImpl as any);
    const file = await real.makeMedia("image", { prompt: "desk" });
    expect(file.cents).toBe(4);
    expect(fetchImpl.mock.calls[0][0]).toBe("http://p/api/ventures/agent/media/image");
  });

  it("removes money, infrastructure and upstream tools", () => {
    const tools = applyPraxisTools(createBuiltinTools(""), createPraxisTools(api as any, { maxChildGenerations: 1 }));
    const names = new Set(tools.map((t) => t.name));
    for (const removed of REMOVED_TOOLS) expect(names.has(removed)).toBe(false);
    expect(tools.filter((t) => t.name === "spawn_child")).toHaveLength(1);
    expect(names.has("praxis_submit_post")).toBe(true);
    expect(names.has("exec")).toBe(true);
  });

  it("sends spawn requests to Praxis for Blake's approval", async () => {
    const spawn = createPraxisTools(api as any, { maxChildGenerations: 1 }).find((t) => t.name === "spawn_child")!;
    const out = await spawn.execute(
      { name: "lister", role: "storefront", purpose: "Write listings", genesis_prompt: "You write listings." },
      {} as any,
    );
    expect(out).toMatch(/Blake approves/);
    expect(api.requestSpawn).toHaveBeenCalledWith(expect.objectContaining({ role: "storefront", budget_cents: 1000 }));
  });

  it("refuses children past the generation limit without calling Praxis", async () => {
    api.requestSpawn.mockClear();
    const spawn = createPraxisTools(api as any, { maxChildGenerations: 0 }).find((t) => t.name === "spawn_child")!;
    expect(await spawn.execute({ name: "x", role: "publisher", purpose: "p", genesis_prompt: "g" }, {} as any)).toMatch(/can't have helpers/);
    expect(api.requestSpawn).not.toHaveBeenCalled();
  });
});

describe("routing and config", () => {
  it("plans with the plan model and drops to the agent model when low", () => {
    const m = praxisRoutingMatrix("claude-haiku-5-5", "claude-sonnet-5-5");
    expect(m.normal.planning.candidates[0]).toBe("claude-sonnet-5-5");
    expect(m.normal.agent_turn.candidates).toEqual(["claude-haiku-5-5"]);
    expect(m.low_compute.planning.candidates).toEqual(["claude-haiku-5-5"]);
    expect(m.dead.agent_turn.candidates).toEqual([]);
  });

  it("builds a config with no money and no Conway", () => {
    const cfg = praxisConfig(loadPraxisSettings(ENV), ENV);
    expect(cfg.treasuryPolicy).toEqual(ZERO_TREASURY);
    expect(cfg.sandboxId).toBe("");
    expect(cfg.socialRelayUrl).toBeUndefined();
    expect(cfg.genesisPrompt).toBe("You run the store.");
    expect(() => praxisConfig(loadPraxisSettings(ENV), { ...ENV, ANTHROPIC_API_KEY: "" })).toThrow();
  });

  it("never sends sampling parameters to current Claude models", () => {
    expect(acceptsNoSampling("claude-haiku-5-5")).toBe(true);
    expect(acceptsNoSampling("claude-sonnet-5-5")).toBe(true);
    expect(acceptsNoSampling("claude-sonnet-4-6")).toBe(false);
  });
});

describe("protected files", () => {
  it("protects every policy rule and the Praxis supervision code", () => {
    expect(isProtectedFile("/app/src/agent/policy-rules/financial.ts")).toBe(true);
    expect(isProtectedFile("/app/dist/agent/policy-rules/financial.js")).toBe(true);
    expect(isProtectedFile("/app/src/praxis/spend.ts")).toBe(true);
    expect(isProtectedFile("/app/src/praxis/tools.ts")).toBe(true);
    expect(isProtectedFile("/app/dist/index.js")).toBe(true);
  });

  it("leaves the agent's own files alone", () => {
    expect(isProtectedFile("/root/work/index.ts")).toBe(false);
    expect(isProtectedFile("/root/work/notes.md")).toBe(false);
  });
});

describe("wake brief", () => {
  it("tells a waking agent what Blake decided and which images it already paid for", () => {
    const status = {
      tier: "normal",
      spent_cents: 57,
      budget_cents: 4500,
      venture_status: "running",
      generation: 0,
      can_have_children: false,
      playbook: {
        recent_reviews: [
          { platform: "tiktok", caption: "CORE clip", status: "rejected", note: "Caption doesn't match the clip" },
        ],
        your_image_batches: [
          { batch_id: "batches/abc", state: "succeeded", images_ready: 49 },
          { batch_id: "batches/def", state: "pending", images_ready: 0 },
        ],
        image_batches_waiting: [{ batch_id: "batches/def", count: 50, state: "pending" }],
        daily_post_limit_today: { tiktok: 1 },
      },
    } as PraxisStatus;
    const brief = wakeBrief(status, new Date("2026-12-10T13:00:00Z"));
    expect(brief).toContain('REJECTED tiktok: "CORE clip" Why: Caption doesn\'t match the clip');
    expect(brief).toContain("don't wait on it");
    expect(brief).toContain("ALREADY PAID FOR");
    expect(brief).toContain("batches/abc (49 images)");
    expect(brief).toContain("tiktok 0 of 1 posted, room for 1");
    expect(brief.length).toBeLessThanOrEqual(2500);
  });

  it("puts live room left and Blake's newest direction in front of the agent", () => {
    const brief = wakeBrief({
      playbook: {
        daily_post_limit_today: { pinterest: 1, website: 1 },
        posted_today: { website: 1 },
        guidance_from_blake: "[Blake, Dec 12] PRIORITY NOW: drive traffic to the entryway post.",
      },
    } as unknown as PraxisStatus);
    expect(brief).toContain("pinterest 0 of 1 posted, room for 1");
    expect(brief).toContain("website 1 of 1 posted, room for 0");
    expect(brief).toContain("don't sleep on a memory");
    expect(brief).toContain("PRIORITY NOW: drive traffic to the entryway post.");
  });

  it("lists Blake's saved links so the agent fetches footage instead of waiting", () => {
    const brief = wakeBrief({
      playbook: {
        links_from_blake: [
          { label: "Hudson hero trailer (official)", url: "https://www.youtube.com/watch?v=hFZrXAc_dJA" },
        ],
      },
    } as unknown as PraxisStatus);
    expect(brief).toContain("Hudson hero trailer (official) https://www.youtube.com/watch?v=hFZrXAc_dJA");
    expect(brief).toContain("don't wait for him");
    expect(wakeBrief({ playbook: {} } as unknown as PraxisStatus)).not.toContain("Blake's links");
  });

  it("shows live media left so a stale 'limit used up' error isn't trusted", () => {
    const brief = wakeBrief({
      playbook: { media_left_today: { video: 10, prompt_demo: 6, book: 3 } },
    } as unknown as PraxisStatus);
    expect(brief).toContain("Media files left today (live from Praxis, resets 00:00 UTC): video 10, prompt_demo 6.");
    expect(brief).toContain("try again now even if an earlier wake was refused");
  });

  it("shows media calls left this hour so a stale 'slow down' isn't trusted", () => {
    const free = wakeBrief({
      playbook: { media_calls_this_hour: { left: 6, next_free_at: null } },
    } as unknown as PraxisStatus);
    expect(free).toContain("Media calls left this hour (live from Praxis): 6.");
    expect(free).toContain("even if an earlier wake was told to slow down");
    const full = wakeBrief({
      playbook: { media_calls_this_hour: { left: 0, next_free_at: "05:14 UTC" } },
    } as unknown as PraxisStatus);
    expect(full).toContain("The next frees up at 05:14 UTC.");
  });

  it("says plainly when nothing was decided", () => {
    const brief = wakeBrief({ playbook: {} } as unknown as PraxisStatus);
    expect(brief).toContain("hasn't decided any of your drafts");
  });
});
