/** Sliding-window rate limiter: requests and input tokens over the last minute, margin included. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RateLimiter } from '../../src/ai/rateLimiter.js';
import { modelById } from './helpers.js';

const GEMMA = modelById('gemma-4-31b-it');

function fakeClock() {
  const clock = { now: 0, waits: [] as number[] };
  const sleep = async (ms: number) => {
    clock.waits.push(ms);
    clock.now += ms;
  };
  return { clock, limiter: new RateLimiter(0.85, sleep, () => clock.now) };
}

/** 8,000 + 8,000 tokens exceed 85% of 16,000: the second request waits for the first to leave the window. */
test('a request waits until the sliding minute has room for its tokens', async () => {
  const { clock, limiter } = fakeClock();
  await limiter.waitForSlot(GEMMA, 8000);
  limiter.record(GEMMA.id, 8000);
  clock.now += 10_000;
  await limiter.waitForSlot(GEMMA, 8000);
  assert.deepEqual(clock.waits, [50_000]);
  assert.equal(clock.now, 60_000);
});

test('the number of requests per minute is limited too', async () => {
  const fast = { ...GEMMA, requestsPerMinute: 5, tokensPerMinute: 1_000_000 };
  const { clock, limiter } = fakeClock();
  for (let i = 0; i < 4; i++) {
    await limiter.waitForSlot(fast, 10);
    limiter.record(fast.id, 10);
    clock.now += 1000;
  }
  assert.equal(clock.now, 4000, 'floor(5 × 0.85) = 4 requests without waiting');
  await limiter.waitForSlot(fast, 10);
  assert.equal(clock.now, 60_000, 'the fifth request waits for the first one to leave the window');
});

test('a request larger than the limit on its own leaves as soon as the window is empty', async () => {
  const { clock, limiter } = fakeClock();
  await limiter.waitForSlot(GEMMA, 50_000);
  assert.equal(clock.now, 0);
});

test('the token count reported by the API replaces the estimate', async () => {
  const { clock, limiter } = fakeClock();
  const entry = limiter.record(GEMMA.id, 12_000);
  entry.tokens = 1_000;
  await limiter.waitForSlot(GEMMA, 8_000);
  assert.equal(clock.now, 0);
});

test('a frozen clock never makes the limiter loop forever', async () => {
  const limiter = new RateLimiter(
    0.85,
    async () => {},
    () => 0,
  );
  limiter.record(GEMMA.id, 20_000);
  await limiter.waitForSlot(GEMMA, 20_000);
});
