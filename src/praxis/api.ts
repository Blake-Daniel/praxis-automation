/**
 * Client for the Praxis automaton endpoints (/api/ventures/agent/*).
 *
 * The automaton's bearer token only lets it report on itself: heartbeat, spend, spawn
 * requests (which wait for Blake) and posts (which go to Blake's review deck).
 */

import type { PraxisSettings } from "./settings.js";

export interface PraxisStatus {
  tier: "normal" | "low" | "paused";
  spent_cents: number;
  budget_cents: number;
  venture_status: string;
  generation: number;
  can_have_children: boolean;
  playbook: Record<string, unknown>;
}

export interface MediaFile {
  id: string;
  kind: string;
  url: string;
  seconds: number | null;
  cents: number;
  pages?: number;
  preview_url?: string;
  spine_inches?: number;
  credit?: string;
  warnings?: string[];
}

export interface ImageBatch {
  batch_id: string;
  state: string;
  count: number;
  images?: { n: number; id?: string; url?: string; error?: string }[];
  cents?: number;
  cents_when_done?: number;
  note?: string;
}

export type MediaKind = "image" | "voice" | "video" | "clip" | "book" | "cover" | "photobook" | "stock" | "ai-clip" | "prompt-demo";

export interface StockResult {
  stock_id: number;
  seconds: number;
  width: number;
  height: number;
  preview_image: string;
  page: string;
  credit: string;
}

export interface FootageFile {
  id: string;
  url: string;
  name: string;
  kind: "video" | "image" | "audio" | "document";
  bytes: number;
}

export interface SpawnRequest {
  name: string;
  role: "venture_scout" | "content_studio" | "publisher" | "storefront";
  purpose: string;
  genesis_prompt: string;
  budget_cents: number;
}

export interface PostRequest {
  platform: string;
  caption: string;
  media_url?: string;
  link_url?: string;
  flags?: string[];
  /** The platform's own form fields, e.g. a pin's title, alt text and board. */
  fields?: PostFields;
}

export interface PostFields {
  title?: string;
  alt_text?: string;
  board?: string;
  board_section?: string;
  topics?: string[];
  // Website posts: the front matter beside the Markdown body in the caption.
  description?: string;
  room?: string;
  slug?: string;
  prices_checked?: string;
  image_url?: string;
  image_alt?: string;
  image_credit?: string;
  image_license?: string;
}

export interface ReviewItem {
  id: string;
  platform: string;
  caption: string;
  media_url?: string | null;
  link_url?: string | null;
  status: string;
  flags?: string[];
  /** Why it failed the quality check, or Blake's reason. */
  note?: string;
}

export class PraxisError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "PraxisError";
  }
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export class PraxisApi {
  constructor(
    private readonly settings: Pick<PraxisSettings, "url" | "token">,
    private readonly fetchImpl: FetchLike = (url, init) => fetch(url, init),
  ) {}

  private async call<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    timeoutMs = 30_000,
  ): Promise<T> {
    const resp = await this.fetchImpl(`${this.settings.url}/api/ventures/agent${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.settings.token}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await resp.text();
    if (!resp.ok) {
      let detail = text;
      try {
        detail = JSON.parse(text)?.detail ?? text;
      } catch {
        // keep the raw text
      }
      throw new PraxisError(`Praxis said no (${resp.status}): ${detail}`, resp.status);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }

  heartbeat(note?: string): Promise<PraxisStatus> {
    return this.call("POST", "/heartbeat", { note: note ?? null });
  }

  spend(category: string, amountCents: number, note?: string): Promise<Record<string, unknown>> {
    return this.call("POST", "/spend", { category, amount_cents: amountCents, note: note ?? null });
  }

  requestSpawn(req: SpawnRequest): Promise<{ id: string; status: string; generation: number }> {
    return this.call("POST", "/spawn", req);
  }

  submitPost(req: PostRequest): Promise<ReviewItem> {
    return this.call("POST", "/posts", req);
  }

  async readyPosts(): Promise<ReviewItem[]> {
    const res = await this.call<{ items: ReviewItem[] }>("GET", "/posts/ready");
    return res.items ?? [];
  }

  /** Images, voiceovers and videos are made by Praxis with Blake's keys; this returns its file. */
  makeMedia(kind: MediaKind, body: Record<string, unknown>): Promise<MediaFile> {
    // Video renders and model calls take longer than a check-in.
    return this.call("POST", `/media/${kind}`, body, 300_000);
  }

  /** Search free Pixabay stock video. */
  async stockSearch(query: string, count?: number): Promise<StockResult[]> {
    const out = await this.call<{ results: StockResult[] }>("POST", "/media/stock/search", { query, count: count ?? 6 });
    return out.results;
  }

  /** Many image prompts as one half-price job; results come back hours later. */
  startImageBatch(prompts: string[], aspect?: string): Promise<ImageBatch> {
    return this.call("POST", "/media/image-batch", { prompts, aspect: aspect ?? "3:4" }, 300_000);
  }

  checkImageBatch(batchId: string): Promise<ImageBatch> {
    return this.call("GET", `/media/image-batch/${encodeURIComponent(batchId)}`, undefined, 300_000);
  }

  /** Praxis downloads a campaign's footage onto the Mac. Long VODs can take many minutes. */
  async fetchFootage(body: { url: string; start?: number; end?: number }): Promise<FootageFile[]> {
    const out = await this.call<{ files: FootageFile[] }>("POST", "/media/fetch", body, 1_800_000);
    return out.files;
  }

  /** Praxis asks Gemini about this venture's own images and returns the answer as text. */
  lookAtImages(media: string[], question: string): Promise<{ answer: string; cents: number }> {
    return this.call("POST", "/media/look", { media, question }, 300_000);
  }

  /** Praxis has Gemini watch and listen to a stretch of this venture's own video. */
  watchVideo(body: { media: string; question: string; start_seconds?: number; seconds?: number }): Promise<{ answer: string; cents: number }> {
    return this.call("POST", "/media/watch", body, 900_000);
  }

  /** Where a /media/... file can be read from inside this container. */
  fileUrl(path: string): string {
    return `${this.settings.url}${path}`;
  }

  markPosted(itemId: string): Promise<ReviewItem> {
    return this.call("POST", `/posts/${encodeURIComponent(itemId)}/posted`);
  }
}
