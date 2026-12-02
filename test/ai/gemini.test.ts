/** Client of the Gemini Interactions API, with a mocked fetch. */
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { GeminiClient, type LlmRequest, type LlmResult } from '../../src/ai/gemini.js';

const REQUEST: LlmRequest = {
  model: 'm',
  system: 's',
  input: 'i',
  thinkingLevel: null,
  temperature: null,
  timeoutMs: 1000,
};

const COMPLETED = {
  status: 'completed',
  usage: { total_tokens: 12, total_input_tokens: 9 },
  steps: [
    { type: 'thought' },
    { type: 'model_output', content: [{ type: 'text', text: '{"jobs":[]}' }] },
  ],
};

interface Call {
  url: string;
  init: RequestInit;
}

afterEach(() => mock.restoreAll());

function mockFetch(respond: () => Response): Call[] {
  const calls: Call[] = [];
  mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return respond();
  });
  return calls;
}

test('the request carries the schema, sends optional settings only when set and stores nothing', async () => {
  const calls = mockFetch(() => Response.json(COMPLETED));
  const client = new GeminiClient('test-key');
  const result = await client.generate({ ...REQUEST, thinkingLevel: 'low', temperature: 0 });
  assert.deepEqual(result, { ok: true, text: '{"jobs":[]}', totalTokens: 12, inputTokens: 9 });
  await client.generate({ ...REQUEST, temperature: 0 });
  await client.generate(REQUEST);
  const bodies = calls.map((call) => JSON.parse(String(call.init.body)));
  assert.deepEqual(
    bodies.map((body) => body.generation_config),
    [
      { max_output_tokens: 8192, thinking_level: 'low', temperature: 0 },
      { max_output_tokens: 8192, temperature: 0 },
      { max_output_tokens: 8192 },
    ],
  );
  assert.equal(bodies[0].store, false);
  assert.equal(bodies[0].response_format.mime_type, 'application/json');
  assert.deepEqual(bodies[0].response_format.schema.required, ['jobs']);
  assert.equal(calls[0]!.url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
});

test('the API key travels in a header, never in the URL or the body', async () => {
  const calls = mockFetch(() => Response.json(COMPLETED));
  await new GeminiClient('secret-key').generate(REQUEST);
  const headers = calls[0]!.init.headers as Record<string, string>;
  assert.equal(headers['x-goog-api-key'], 'secret-key');
  assert.equal(headers['Api-Revision'], '2026-05-20');
  assert.ok(!calls[0]!.url.includes('secret-key'));
  assert.ok(!String(calls[0]!.init.body).includes('secret-key'));
});

test('failures are sorted by what the chain should do next', async () => {
  const cases: Array<[() => Response, Partial<Extract<LlmResult, { ok: false }>>]> = [
    [
      () => Response.json({ error: { code: 'quota_exceeded' } }, { status: 429 }),
      { kind: 'model', reason: 'HTTP 429 quota_exceeded', retryAfterMs: null },
    ],
    [
      () =>
        Response.json(
          { error: { code: 'rate_limit_exceeded' } },
          { status: 429, headers: { 'retry-after': '30' } },
        ),
      { kind: 'retry', retryAfterMs: 30_000 },
    ],
    [
      () => new Response('busy', { status: 503 }),
      { kind: 'retry', reason: 'HTTP 503 http_503', retryAfterMs: null },
    ],
    [
      () => Response.json({ error: { code: 'invalid_argument' } }, { status: 400 }),
      { kind: 'model', reason: 'HTTP 400 invalid_argument' },
    ],
    [
      () => Response.json({ status: 'incomplete', steps: [] }),
      { kind: 'batch', reason: 'unusable response (status incomplete)' },
    ],
    [
      () =>
        Response.json({
          status: 'completed',
          steps: [{ type: 'model_output', content: [{ text: '  ' }] }],
        }),
      { kind: 'batch' },
    ],
  ];
  for (const [respond, expected] of cases) {
    mock.restoreAll();
    mockFetch(respond);
    const result = await new GeminiClient('k').generate(REQUEST);
    assert.equal(result.ok, false);
    assert.deepEqual(
      { ...expected },
      Object.fromEntries(
        Object.keys(expected).map((key) => [key, (result as Record<string, unknown>)[key]]),
      ),
    );
  }
});

test('a timeout or a network error is a temporary failure', async () => {
  mock.method(globalThis, 'fetch', async () =>
    Promise.reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' })),
  );
  const client = new GeminiClient('k');
  assert.deepEqual(await client.generate({ ...REQUEST, timeoutMs: 90_000 }), {
    ok: false,
    kind: 'retry',
    reason: 'timeout of 90 s exceeded',
    retryAfterMs: null,
  });
  mock.restoreAll();
  mock.method(globalThis, 'fetch', async () => Promise.reject(new TypeError('fetch failed')));
  assert.deepEqual(await client.generate(REQUEST), {
    ok: false,
    kind: 'retry',
    reason: 'network error',
    retryAfterMs: null,
  });
});
