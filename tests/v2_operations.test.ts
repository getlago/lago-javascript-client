import {
  assertEquals,
  assertExists,
} from "https://deno.land/std@0.196.0/assert/mod.ts";
import { ClientV2, V2 } from "../mod.ts";
import type { HttpResponse } from "../mod.ts";
import { contracts } from "../openapi/v2_contracts.ts";

Deno.test("v2 covers the complete pinned specification", () => {
  assertEquals(V2.OPENAPI_REVISION, "da58e617cebd16c790cca833e5cf697eaa36a08a");
  assertEquals(contracts.length, 156);
  assertEquals(new Set(contracts.map((item) => item.operationId)).size, 156);
});

type Operation = (
  ...args: unknown[]
) => Promise<HttpResponse<unknown, unknown>>;

for (const contract of contracts) {
  Deno.test(`v2 HTTP contract: ${contract.operationId}`, async () => {
    const ids = Object.fromEntries(
      [...contract.path.matchAll(/\{([^}]+)\}/g)].map((
        [, name],
      ) => [name, `${name}-123`]),
    );
    const camelIds = Object.fromEntries(
      Object.entries(ids).map((
        [name, value],
      ) => [
        name.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()),
        value,
      ]),
    );
    let sent = false;
    const client = ClientV2("test-key", {
      customFetch: async (input, init) => {
        sent = true;
        const request = new Request(input, init);
        const url = new URL(request.url);
        assertEquals(url.origin, "https://api.getlago.com");
        assertEquals(
          url.pathname,
          "/api/v2" +
            contract.path.replace(/\{([^}]+)\}/g, (_, name) => ids[name]),
        );
        assertEquals(request.method, contract.method);
        assertEquals(request.headers.get("Authorization"), "Bearer test-key");
        for (const [key, value] of Object.entries(contract.query)) {
          if (Array.isArray(value)) {
            assertEquals(url.searchParams.getAll(key), value);
          } else assertEquals(url.searchParams.get(key), String(value));
        }
        const content = await request.text();
        assertEquals(content ? JSON.parse(content) : undefined, contract.body);
        return new Response(
          contract.response === null ? null : JSON.stringify(contract.response),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "X-Lago-Endpoint-Status": "beta",
            },
          },
        );
      },
    });
    const group =
      (client as unknown as Record<string, Record<string, Operation>>)[
        contract.group
      ];
    assertExists(group, `Missing resource group: ${contract.group}`);
    const operation = group[contract.operationId];
    assertEquals(typeof operation, "function");
    // TypeScript parameter types have been erased at runtime. Use the generated
    // argument names to invoke every binding, including optional body/query args.
    const signature = operation.toString().match(/^\s*\(([^)]*)\)\s*=>/);
    assertExists(
      signature,
      `Unexpected generated signature: ${contract.operationId}`,
    );
    const names = signature[1].split(",").map((name) =>
      name.split("=")[0].trim()
    ).filter(Boolean);
    const args = names.map((name) => {
      if (name === "query") return contract.query;
      if (name === "data") return contract.body;
      if (name === "params") return {};
      assertExists(camelIds[name], `Unknown path argument: ${name}`);
      return camelIds[name];
    });
    const response = await operation(...args);
    assertEquals(sent, true);
    assertEquals(response.data, contract.response);
    assertEquals(response.error, null);
    assertEquals(response.headers.get("X-Lago-Endpoint-Status"), "beta");
  });
}

Deno.test("v2 encodes identifiers in generated endpoint bindings", async () => {
  const client = ClientV2("key", {
    customFetch: (input) => {
      assertEquals(
        String(input),
        "https://api.getlago.com/api/v2/contracts/acme%2Fus/applied_rate_cards/card%2Eone/rate_phases/phase%20one",
      );
      return Promise.resolve(
        new Response(JSON.stringify({ rate_phase: { code: "phase one" } })),
      );
    },
  });
  await client.contractRatePhases.patchContractRatePhase(
    "acme/us",
    "card.one",
    "phase one",
    { rate_phase: { name: null } },
  );
});

Deno.test("v2 draft creation and publishing use separate body and query fields", async () => {
  const requests: Request[] = [];
  const client = ClientV2("key", {
    customFetch: (input, init) => {
      const request = new Request(input, init);
      requests.push(request);
      return Promise.resolve(
        new Response(
          JSON.stringify({
            contract: {
              external_id: "contract-1",
              code: "default",
              status: requests.length === 1 ? "draft" : "pending",
            },
          }),
        ),
      );
    },
  });
  const { data: draft } = await client.contracts.createContract({
    contract: {
      external_id: "contract-1",
      external_customer_id: "customer-1",
      code: "default",
      status: "draft",
      started_at: "2027-01-01T00:00:00Z",
    },
  });
  assertEquals(draft.contract.status, "draft");
  const { data: published } = await client.contracts.publishContract(
    "contract-1",
    { contract_code: "default", "expands[]": ["applied_rate_cards"] },
  );
  assertEquals(published.contract.status, "pending");
  assertEquals((await requests[0].json()).contract.code, "default");
  assertEquals(await requests[1].text(), "");
  assertEquals(
    new URL(requests[1].url).searchParams.get("contract_code"),
    "default",
  );
});

Deno.test("v2 updates legacy contracts with a null code without sending a code", async () => {
  const client = ClientV2("key", {
    customFetch: async (input, init) => {
      assertEquals(await new Request(input, init).json(), {
        contract: { name: "Renamed" },
      });
      return new Response(
        JSON.stringify({ contract: { name: "Renamed", code: null } }),
      );
    },
  });
  const response = await client.contracts.patchContract("legacy-1", {
    contract: { name: "Renamed" },
  });
  assertEquals(response.data.contract.code, null);
});
