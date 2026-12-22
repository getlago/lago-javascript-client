# API v2 (beta)

The v2 client supports all 214 operations in the [OpenAPI specification at commit
79c7143](https://github.com/getlago/lago-openapi/blob/79c7143f993cca3951806f1229f8ddb32aa205b4/openapi-v2.yaml).
Use an organization with the product catalog enabled and an API key with the required resource permissions.

## Configure the client

```typescript
import { ClientV2, getLagoError, LagoV2RateLimitError } from "lago-javascript-client";
import type { V2 } from "lago-javascript-client";

const client = ClientV2("your-api-key", {
  baseUrl: "https://api.eu.getlago.com/",
});
```

`baseUrl` accepts the server URL with or without `/api/v2`, including a custom path prefix.
The existing `Client` continues to use API v1. Both clients support `customFetch`, request headers,
cancellation signals, and security workers.

## Requests and responses

Methods follow the existing JavaScript client convention: resource groups use camel case, methods
use their OpenAPI operation IDs, and mutation bodies include the documented JSON root key.
Responses retain their envelope under `response.data`; status and headers remain available.

```typescript
const tax = await client.taxes.createTax({
  tax: { code: "vat", name: "VAT", rate: 20 },
});
console.log(tax.data.tax.code, tax.status);

await client.taxes.patchTax("vat", { tax: { description: null } });
await client.taxes.destroyTax("vat");
```

Use the exported `V2` namespace to name request and response types, for example
`V2.ContractCreateInput` and `V2.ContractObject`.
JSON serialization omits `undefined` values and preserves explicit `null`, `false`, zero, empty arrays,
and empty objects. Decimal and timestamp strings retain their precision. Additional response fields
are preserved.

## Cursor pagination, filters, and expansions

```typescript
const page = await client.customers.findAllCustomers({
  limit: 20,
  include_total_count: true,
  "currencies[]": ["EUR", "USD"],
  metadata: { reference: "account-123" },
  has_customer_type: false,
});

if (page.data.meta.next_cursor) {
  const next = await client.customers.findAllCustomers({
    limit: 20,
    after: page.data.meta.next_cursor,
    "currencies[]": ["EUR", "USD"],
    metadata: { reference: "account-123" },
    has_customer_type: false,
  });
}

const customer = await client.customers.findCustomer("customer-123", {
  "expands[]": ["taxes", "metadata"],
});
```

Use `limit` and either `after` or `before`. Preserve filters between pages and treat cursors as opaque strings.
Use the bracketed query names shown by the generated method types. Nested filters are encoded with
bracket notation. Null and undefined query values are omitted; false and empty strings are sent.
Only request expansions supported by the endpoint.

## Draft contracts

A new contract requires `code`. Older contracts can have a null code, and updates do not require a code.
A draft also requires `started_at`; it remains a draft until published.

```typescript
const input: V2.ContractCreateInput = {
  contract: {
    external_id: "contract-123",
    external_customer_id: "customer-123",
    code: "default",
    status: "draft",
    started_at: new Date(Date.now() + 86_400_000).toISOString(),
  },
};

const draft = await client.contracts.createContract(input);
await client.contracts.patchContract("contract-123", {
  contract: { name: "Updated draft" },
});

const published = await client.contracts.publishContract("contract-123");
console.log(published.data.contract.status); // pending: its start is in the future
```

Pass `contract_code` in the query when multiple contracts share an external ID:

```typescript
await client.contracts.publishContract("contract-123", {
  contract_code: "default",
  "expands[]": ["applied_rate_cards"],
});
```

Contract lookup, update, and nested-resource methods also accept the optional `contract_code` query parameter.

## Nested resources

Pass all parent identifiers before the child identifier and request body, as shown by each method's signature.
Identifiers are encoded as individual path segments, including periods in metadata keys.

```typescript
const rates = await client.rateCardRates.findAllRateCardRates("storage-rates");
const phases = await client.contractRatePhases.findAllContractRatePhases("contract-123", "storage-rates");
const invoices = await client.customers.findAllCustomerInvoices("customer-123", { limit: 20 });

await client.creditNotes.deleteCreditNoteMetadataKey("credit-note-id", "reference.name");
```

Rate and phase lists return complete collections without pagination metadata.
Actions with empty success bodies return a response with `data: null`.

## Webhook signing keys

```typescript
const endpoint = await client.webhookEndpoints.createWebhookEndpoint(
  { webhook_endpoint: { webhook_url: "https://example.com/webhooks/lago", signature_algo: "standard_webhooks" } },
  { "expands[]": ["signing_keys"] },
);

const keys = endpoint.data.webhook_endpoint.signing_keys;
```

Find, update, and patch operations also support signing-key expansions. Reading signing keys requires
webhook endpoint write permission. List and delete operations do not support expansions.

## Errors and rate limits

```typescript
try {
  await client.taxes.createTax({ tax: { code: "vat", name: "VAT", rate: 20 } });
} catch (error) {
  if (error instanceof LagoV2RateLimitError) {
    console.log(error.reset, error.code, error.details);
  } else {
    const body = await getLagoError<typeof client.taxes.createTax>(error);
    console.log(body.code, body.details);
  }
}
```

HTTP failures retain their status, headers, and structured response body. The existing `getLagoError`
helper supports both v1 and v2 responses and v2 rate-limit errors.

The v2 client retries HTTP 429 responses up to three times by default. Configure this with
`rateLimitRetry`, including `maxRetries`, `retryOnRateLimit`, `maxRetryDelay`, and
`onRateLimitInfo`. `LagoV2RateLimitError` extends the existing `LagoRateLimitError` and also
exposes the v2 error `code`, `details`, `response`, and request `url`.

## Development

The existing build generates both API clients. V2 generation is pinned to the specification revision above.
Generated files remain under the ignored `openapi/` directory, following the v1 convention.
The generator preserves required contract fields, nullable arrays, and forbidden pricing properties in the generated types.

```bash
deno task build
deno task typecheck
deno test tests/v2_http.test.ts tests/v2_operations.test.ts tests/v2_types.test.ts
```

These tests use mocked HTTP responses and do not require a running API server.

## Features, entitlements, wallets, and alerts

```typescript
await client.features.findFeature("analytics", { "expands[]": ["privileges"] });
await client.planEntitlements.createPlanEntitlement("standard", {
  entitlement: { feature_code: "analytics", values: [{ privilege_code: "seats", value: 10 }] },
});
await client.planEntitlements.findAllPlanEntitlements("standard", { limit: 50 });
await client.contractEntitlements.updateContractEntitlementValue(
  "contract-123", "analytics", "seats", { value: 20 }, { contract_code: "annual" },
);
await client.contractWalletTransactions.findAllContractWalletTransactions(
  "contract-123", "prepaid", { contract_code: "annual" },
);
```

Plan and contract wallets support create, retrieve, update, and delete operations. Wallet transactions are read-only.
Wallet operations require catalog wallets to be enabled for the organization.
Contract alerts and plan/contract wallet alerts have separate resource accessors. Contract usage alerts monitor all contract versions sharing an external identifier; they do not accept `contract_code`.
Privilege and wallet-alert lists return the complete collection without cursor metadata. Wallet, transaction, feature, contract-alert, plan entitlement, and contract entitlement lists use cursor pagination.

Current usage contains totals for each rate card and a `segments` array with each segment's pricing, units, amount, and timestamps.
Applied contract rate cards accept `billing_scope` (`cycle` or `segment`).

## Response decoding and cancellation

`LagoV2ResponseDecodeError` retains the response, status, URL, raw body, and parsing error when a successful response is not valid JSON.
The client does not retry decoding failures. Check whether a create succeeded before retrying it.
A trailing `/api/v1` in a base URL is replaced with `/api/v2`. Cancellation also interrupts rate-limit backoff.
