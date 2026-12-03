import { assertEquals } from "https://deno.land/std@0.196.0/assert/mod.ts";
import { ClientV2 } from "../mod.ts";
import { responses } from "./fixtures/v2_responses.ts";

Deno.test("v2 reads independent contract, usage, webhook, and wallet invoice responses", async () => {
  const client = ClientV2("key", {
    customFetch: async (input) => {
      const path = new URL(String(input)).pathname;
      const body = path.endsWith("current_usage")
        ? responses.current_usage
        : path.endsWith("webhook_endpoints")
        ? responses.webhook_endpoints
        : path.startsWith("/api/v2/invoices/")
        ? responses.credit_purchase_invoice
        : responses.contract;
      return new Response(JSON.stringify(body), {
        headers: { "content-type": "application/json" },
      });
    },
  });
  assertEquals(
    (await client.contracts.findContract("contract-123")).data,
    responses.contract,
  );
  assertEquals(
    (await client.contracts.findContractCurrentUsage("contract-123")).data,
    responses.current_usage,
  );
  assertEquals(
    (await client.webhookEndpoints.findAllWebhookEndpoints()).data,
    responses.webhook_endpoints,
  );
  assertEquals(
    (await client.invoices.findInvoice("invoice-1", { "expands[]": ["fees"] }))
      .data,
    responses.credit_purchase_invoice,
  );
});
