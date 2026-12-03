import { assertEquals } from "../dev_deps.ts";
import { ClientV2, V2 } from "../mod.ts";

Deno.test("v2 requires body code only when creating a contract", () => {
  const create: V2.ContractCreateInput = {
    contract: {
      external_id: "contract-1",
      external_customer_id: "customer-1",
      code: "default",
      status: "draft",
    },
  };
  const update: V2.ContractUpdateInput = { contract: { name: "Updated" } };
  const legacy: Pick<V2.ContractObject, "code"> = { code: null };
  assertEquals(create.contract.code, "default");
  assertEquals(update.contract.name, "Updated");
  assertEquals(legacy.code, null);
  const missing: V2.ContractCreateInput = {
    // @ts-expect-error code is required on creation by Contracts::CreateService.
    contract: { external_id: "contract-1", external_customer_id: "customer-1" },
  };
  void missing;
});

Deno.test("v2 contract_code remains optional for unambiguous lookups and publishing", () => {
  type Query = Parameters<
    ReturnType<typeof ClientV2>["contracts"]["publishContract"]
  >[1];
  const omitted: Query = undefined;
  const specified: Query = { contract_code: "default" };
  assertEquals(omitted, undefined);
  assertEquals(specified.contract_code, "default");
  type NestedQuery = Parameters<
    ReturnType<typeof ClientV2>["contractRatePhases"]["patchContractRatePhase"]
  >[4];
  const nestedOmitted: NestedQuery = undefined;
  const nestedSpecified: NestedQuery = { contract_code: "default" };
  assertEquals(nestedOmitted, undefined);
  assertEquals(nestedSpecified.contract_code, "default");
});

Deno.test("v2 pricing types reject removed grouping keys without losing decimal types", () => {
  const properties: V2.RatePropertiesInput = {
    amount: "123.4567890123456789",
    custom_model: { name: "example" },
  };
  const invalid: V2.RatePropertiesInput = {
    // @ts-expect-error pricing_group_keys is not accepted in v2 rate properties.
    pricing_group_keys: ["region"],
  };
  const invalidResponse: V2.RatePropertiesObject = {
    // @ts-expect-error pricing_group_keys is not returned in v2 rate properties.
    pricing_group_keys: ["region"],
  };
  const tier: V2.RateTierInput = {
    // @ts-expect-error tier lower bounds are derived by the API.
    from_value: "0",
  };
  assertEquals(properties.amount, "123.4567890123456789");
  void invalid;
  void invalidResponse;
  void tier;
});

Deno.test("v2 webhook inputs use Standard Webhooks and expose typed signing keys", () => {
  const endpoint: V2.WebhookEndpointCreateInput = {
    webhook_endpoint: {
      webhook_url: "https://example.com/lago",
      signature_algo: "standard_webhooks",
      event_types: [],
    },
  };
  assertEquals(endpoint.webhook_endpoint.signature_algo, "standard_webhooks");
  const invalid: V2.WebhookEndpointCreateInput = {
    webhook_endpoint: {
      webhook_url: "https://example.com/lago",
      // @ts-expect-error only Standard Webhooks can be selected in v2.
      signature_algo: "jwt",
    },
  };
  void invalid;
});

Deno.test("getLagoError preserves the inferred v2 error schema", async () => {
  const { getLagoError } = await import("../mod.ts");
  const client = ClientV2("key");
  const error = await getLagoError<typeof client.contracts.createContract>(
    new Response(JSON.stringify({ code: "validation_errors", details: [] })),
  );
  const code: string = error.code;
  assertEquals(code, "validation_errors");
  // @ts-expect-error v2 uses details, not the legacy error_details field.
  void error.error_details;
});
