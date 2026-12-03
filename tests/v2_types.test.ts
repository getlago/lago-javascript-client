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

Deno.test("v2 exposes segmented usage and typed wallet selectors", () => {
  const segment: V2.RateCardUsageSegmentObject = {
    rate_model: "standard",
    rate_properties: { amount: "100.000000000001" },
    units: "1.25",
    events_count: 1,
    amount_cents: 125,
    from_datetime: "2022-04-29T08:59:51.123456Z",
    to_datetime: "2022-04-30T08:59:51.123456Z",
  };
  const selector: V2.CatalogWalletSelectorObject = {
    type: "product_filters",
    code: "eu",
    product_code: "api_requests",
  };
  assertEquals(segment.rate_properties.amount, "100.000000000001");
  assertEquals(selector.product_code, "api_requests");

  const privilege: V2.FeaturePrivilegeCreateInput = {
    privilege: {
      code: "tier",
      value_type: "select",
      // @ts-expect-error select options must be strings.
      select_options: [123],
    },
  };
  const invalidSelector: V2.CatalogWalletSelectorInput = {
    type: "product",
    code: "api_requests",
    // @ts-expect-error the filter flag is a boolean, not a string.
    with_product_filters: "false",
  };
  // @ts-expect-error billing_time is no longer a contract response field.
  type RemovedBillingTime = V2.ContractObject["billing_time"];
  void privilege;
  void invalidSelector;
  const removed: RemovedBillingTime = undefined;
  void removed;
});
