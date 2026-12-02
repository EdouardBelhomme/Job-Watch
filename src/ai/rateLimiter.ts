/**
 * Sliding-window rate limiter for the free-tier per-minute limits of each model: requests and
 * input tokens over the last 60 seconds, counting the request about to be sent.
 */
import type { AiModelConfig } from '../../config/ai.js';

const WINDOW_MS = 60_000;

export interface RequestEntry {
  at: number;
  tokens: number;
}

export class RateLimiter {
  private readonly windows = new Map<string, RequestEntry[]>();

  constructor(
    private readonly margin: number,
    private readonly sleep: (ms: number) => Promise<void>,
    private readonly now: () => number,
  ) {}

  /**
   * Waits until a request of `tokens` input tokens fits in the model's limits, margin included.
   * A request larger than the limit on its own leaves as soon as the window is empty. Returns
   * early when the clock does not move during a wait (fake clocks in tests).
   */
  async waitForSlot(model: AiModelConfig, tokens: number): Promise<void> {
    const maxRequests = Math.max(1, Math.floor(model.requestsPerMinute * this.margin));
    const maxTokens = model.tokensPerMinute * this.margin;
    for (;;) {
      const window = this.prune(model.id);
      const used = window.reduce((sum, entry) => sum + entry.tokens, 0);
      if (window.length === 0) return;
      if (window.length < maxRequests && used + tokens <= maxTokens) return;
      const before = this.now();
      await this.sleep(Math.max(1, window[0]!.at + WINDOW_MS - before));
      if (this.now() === before) return;
    }
  }

  /** Records a request sent now; the caller may correct `tokens` once the API reports them. */
  record(modelId: string, tokens: number): RequestEntry {
    const entry = { at: this.now(), tokens };
    const window = this.windows.get(modelId) ?? [];
    window.push(entry);
    this.windows.set(modelId, window);
    return entry;
  }

  private prune(modelId: string): RequestEntry[] {
    const current = this.now();
    const window = (this.windows.get(modelId) ?? []).filter(
      (entry) => current - entry.at < WINDOW_MS,
    );
    this.windows.set(modelId, window);
    return window;
  }
}
