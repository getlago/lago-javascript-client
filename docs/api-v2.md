# API v2 (beta)

Configure the v2 client separately from the existing `Client`, which continues to use API v1.

```typescript
import { ClientV2 } from "lago-javascript-client";

const client = ClientV2("your-api-key", {
  baseUrl: "https://api.eu.getlago.com/",
});
```

`baseUrl` accepts the server URL, with or without `/api/v2`. The client also supports
`customFetch`, request headers, cancellation signals, and security workers.

Responses follow the existing client format: `response.data` contains the response body.
HTTP failures retain their status, headers, and structured response body. Use the existing
`getLagoError` helper to read errors.

The v2 client retries HTTP 429 responses up to three times by default. Configure this with
`rateLimitRetry`, including `maxRetries`, `retryOnRateLimit`, `maxRetryDelay`, and
`onRateLimitInfo`. `LagoV2RateLimitError` extends the existing `LagoRateLimitError` and also
exposes the v2 error `code`, `details`, `response`, and request `url`.
