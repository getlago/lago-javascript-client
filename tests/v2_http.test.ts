import {
  assertEquals,
  assertRejects,
  assertThrows,
} from "https://deno.land/std@0.196.0/assert/mod.ts";
import {
  ClientV2,
  getLagoError,
  LagoRateLimitError,
  LagoV2RateLimitError,
  LagoV2ResponseDecodeError,
} from "../mod.ts";
import { encodePathSegment } from "../v2/http_client.ts";

function jsonResponse(data: unknown, init?: ResponseInit): Response {
  const headers = new Headers(init?.headers);
  headers.set("Content-Type", "application/json");
  return new Response(JSON.stringify(data), { ...init, headers });
}

function mockFetch(
  handler: (request: Request) => Response | Promise<Response>,
): typeof fetch {
  return async (input, init) => await handler(new Request(input, init));
}

Deno.test("v2 server configuration supports cloud hosts and custom prefixes", () => {
  assertEquals(ClientV2("key").baseUrl, "https://api.getlago.com/api/v2");
  for (
    const baseUrl of [
      "https://api.eu.getlago.com/",
      "https://api.eu.getlago.com/api/v2/",
      "https://api.eu.getlago.com/api/v1/",
    ]
  ) {
    assertEquals(
      ClientV2("key", { baseUrl }).baseUrl,
      "https://api.eu.getlago.com/api/v2",
    );
  }
  assertEquals(
    ClientV2("key", { baseUrl: "http://localhost:3000/lago/" }).baseUrl,
    "http://localhost:3000/lago/api/v2",
  );
});

Deno.test("v2 JSON requests preserve null, false, zero, arrays, and objects", async () => {
  const body = {
    item: {
      description: null,
      enabled: false,
      count: 0,
      values: [],
      settings: {},
    },
  };
  const client = ClientV2("test-key", {
    baseUrl: "http://localhost:3000/lago/",
    customFetch: mockFetch(async (request) => {
      assertEquals(request.url, "http://localhost:3000/lago/api/v2/items");
      assertEquals(request.method, "PATCH");
      assertEquals(request.headers.get("Authorization"), "Bearer test-key");
      assertEquals(request.headers.get("Content-Type"), "application/json");
      assertEquals(await request.json(), body);
      return jsonResponse({
        item: {
          precise_amount: "123.4567890123456789",
          created_at: "2026-12-02T12:34:56.123456Z",
        },
      });
    }),
  });
  const { data } = await client.request<
    { item: { precise_amount: string; created_at: string } }
  >({
    path: "/items",
    method: "PATCH",
    secure: true,
    body,
  });
  assertEquals(data.item.precise_amount, "123.4567890123456789");
  assertEquals(data.item.created_at, "2026-12-02T12:34:56.123456Z");
  assertEquals(body.item.description, null);
});

Deno.test("v2 query serialization supports bracketed arrays, nested filters, false, and cursors", async () => {
  const client = ClientV2("key", {
    customFetch: mockFetch((request) => {
      const query = new URL(request.url).searchParams;
      assertEquals(query.getAll("currencies[]"), ["EUR", "USD"]);
      assertEquals(query.getAll("expands[]"), ["taxes", "metadata"]);
      assertEquals(query.get("metadata[team]"), "a&b");
      assertEquals(query.get("metadata[reference]"), "");
      assertEquals(query.get("after"), "+/=");
      assertEquals(query.get("include_total_count"), "false");
      assertEquals(query.has("skip"), false);
      return jsonResponse({
        items: [],
        meta: { next_cursor: null, prev_cursor: null },
      });
    }),
  });
  const response = await client.request({
    path: "/items",
    method: "GET",
    query: {
      currencies: ["EUR", "USD"],
      "expands[]": ["taxes", "metadata"],
      metadata: { team: "a&b", reference: "" },
      after: "+/=",
      include_total_count: false,
      skip: undefined,
    },
  });
  assertEquals(response.data, {
    items: [],
    meta: { next_cursor: null, prev_cursor: null },
  });
});

Deno.test("v2 path segments encode slashes, dots, and reserved characters", () => {
  assertEquals(
    encodePathSegment("reference.name +/#%"),
    "reference%2Ename%20%2B%2F%23%25",
  );
  for (const value of ["", null, undefined]) {
    assertThrows(
      () => encodePathSegment(value),
      TypeError,
      "identifiers",
    );
  }
});

for (const status of [400, 401, 403, 404, 422, 500]) {
  Deno.test(`v2 HTTP ${status} errors retain structured details`, async () => {
    const body = {
      code: "validation_errors",
      details: [{ code: "value_is_mandatory", field: "name", meta: {} }],
    };
    const client = ClientV2("key", {
      customFetch: mockFetch(() => jsonResponse(body, { status })),
    });
    try {
      await client.request<unknown, typeof body>({
        path: "/items",
        method: "GET",
      });
      throw new Error("Expected HTTP failure");
    } catch (error) {
      if (!(error instanceof Response)) throw error;
      assertEquals(error.status, status);
      assertEquals(
        await getLagoError<typeof client.request<unknown, typeof body>>(error),
        body,
      );
    }
  });
}

Deno.test("v2 non-JSON HTTP failures retain the original body", async () => {
  const client = ClientV2("key", {
    customFetch: mockFetch(() => new Response("Bad gateway", { status: 502 })),
  });
  try {
    await client.request<unknown, string>({ path: "/items", method: "GET" });
    throw new Error("Expected failure");
  } catch (error) {
    if (!(error instanceof Response)) throw error;
    assertEquals(
      await getLagoError<typeof client.request<unknown, string>>(error),
      "Bad gateway",
    );
  }
});

for (const text of ["", " \n"]) {
  Deno.test(`v2 empty success body ${JSON.stringify(text)} returns null`, async () => {
    const client = ClientV2("key", {
      customFetch: mockFetch(() => new Response(text)),
    });
    const response = await client.request({
      path: "/items/action",
      method: "POST",
    });
    assertEquals(response.data, null);
    assertEquals(response.error, null);
  });
}

for (const retry of [false, true]) {
  Deno.test(`v2 exhausted rate limits preserve the v2 error body (retry: ${retry})`, async () => {
    let attempts = 0;
    const body = { code: "rate_limit_exceeded", details: [] };
    const client = ClientV2("key", {
      rateLimitRetry: {
        retryOnRateLimit: retry,
        maxRetries: retry ? 1 : 3,
        maxRetryDelay: 0,
      },
      customFetch: mockFetch(() => {
        attempts++;
        return jsonResponse(body, {
          status: 429,
          headers: { "x-ratelimit-limit": "100", "x-ratelimit-reset": "2" },
        });
      }),
    });
    try {
      await client.request<unknown, typeof body>({
        path: "/items",
        method: "GET",
      });
      throw new Error("Expected failure");
    } catch (error) {
      if (!(error instanceof LagoV2RateLimitError)) throw error;
      assertEquals(error instanceof LagoRateLimitError, true);
      assertEquals(error.status, 429);
      assertEquals(error.code, "rate_limit_exceeded");
      assertEquals(error.limit, 100);
      assertEquals(error.reset, 2);
      assertEquals(
        await getLagoError<typeof client.request<unknown, typeof body>>(error),
        body,
      );
    }
    assertEquals(attempts, retry ? 2 : 1);
  });
}

Deno.test("v2 retries retain request body and emit rate limit observations", async () => {
  let attempts = 0;
  const observations: unknown[] = [];
  const client = ClientV2("key", {
    rateLimitRetry: {
      maxRetries: 1,
      maxRetryDelay: 0,
      onRateLimitInfo: (info) => observations.push(info),
    },
    customFetch: mockFetch(async (request) => {
      assertEquals(await request.json(), { item: { description: null } });
      return ++attempts === 1
        ? jsonResponse({ code: "rate_limit_exceeded", details: [] }, {
          status: 429,
        })
        : jsonResponse({ item: { code: "item-1" } }, {
          headers: {
            "x-ratelimit-remaining": "90",
            "x-ratelimit-limit": "100",
          },
        });
    }),
  });
  const response = await client.request({
    path: "/items",
    method: "PATCH",
    body: { item: { description: null } },
  });
  assertEquals(response.data, { item: { code: "item-1" } });
  assertEquals(attempts, 2);
  assertEquals(observations.length, 1);
});

Deno.test("v2 preserves Headers instances from defaults and individual requests", async () => {
  const client = ClientV2("key", {
    baseApiParams: { headers: new Headers({ "X-Default": "default" }) },
    customFetch: mockFetch((request) => {
      assertEquals(request.headers.get("X-Default"), "default");
      assertEquals(request.headers.get("X-Request"), "request");
      assertEquals(request.headers.get("Authorization"), "Bearer key");
      return jsonResponse({});
    }),
  });
  await client.request({
    path: "/items",
    method: "GET",
    secure: true,
    headers: new Headers({ "X-Request": "request" }),
  });
});

Deno.test("v2 cancellation tokens abort a pending request", async () => {
  const client = ClientV2("key", {
    customFetch: (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")), { once: true });
      }),
  });
  const request = client.request({
    path: "/items",
    method: "GET",
    cancelToken: "test",
  });
  client.abortRequest("test");
  await assertRejects(() => request, DOMException, "Aborted");
});

Deno.test("v2 decoding errors retain the successful HTTP response without retrying", async () => {
  let calls = 0;
  const client = ClientV2("key", {
    customFetch: mockFetch(() => {
      calls++;
      return new Response("not JSON", {
        headers: { "x-request-id": "request-1" },
      });
    }),
  });
  const error = await assertRejects(
    () => client.request({ path: "/items", method: "POST" }),
    LagoV2ResponseDecodeError,
  );
  assertEquals(error.status, 200);
  assertEquals(error.url, "https://api.getlago.com/api/v2/items");
  assertEquals(error.body, "not JSON");
  assertEquals(error.response.headers.get("x-request-id"), "request-1");
  assertEquals(error.cause instanceof SyntaxError, true);
  assertEquals(calls, 1);
});

Deno.test("v2 cancellation interrupts rate limit backoff", async () => {
  let calls = 0;
  const controller = new AbortController();
  const client = ClientV2("key", {
    customFetch: mockFetch(() => {
      calls++;
      setTimeout(() => controller.abort(), 0);
      return jsonResponse({ code: "rate_limit_exceeded" }, {
        status: 429,
        headers: { "x-ratelimit-reset": "20" },
      });
    }),
  });
  const started = Date.now();
  await assertRejects(
    () =>
      client.request({
        path: "/items",
        method: "GET",
        signal: controller.signal,
      }),
    DOMException,
  );
  assertEquals(calls, 1);
  assertEquals(Date.now() - started < 2000, true);
});
