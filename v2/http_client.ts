import type {
  ApiConfig,
  FullRequestParams,
  HttpResponse,
  RequestParams,
} from "../openapi/client.ts";
import {
  createRateLimitFetch,
  type RateLimitFetchConfig,
} from "../rate_limit_fetch.ts";
import { LagoRateLimitError } from "../rate_limit_error.ts";

export interface LagoClientV2Config<SecurityDataType = unknown>
  extends ApiConfig<SecurityDataType> {
  rateLimitRetry?: RateLimitFetchConfig;
}

export interface V2ErrorDetail {
  code: string;
  field: string;
  meta: Record<string, unknown>;
}

export class LagoV2RateLimitError extends LagoRateLimitError {
  readonly status = 429;
  readonly code: string | null;
  readonly details: V2ErrorDetail[];

  constructor(
    error: LagoRateLimitError,
    readonly response: HttpResponse<unknown, unknown>,
    readonly url: string,
  ) {
    super(error.limit, error.remaining, error.reset);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = "LagoV2RateLimitError";
    const body = response.error as { code?: unknown; details?: unknown } | null;
    this.code = typeof body?.code === "string" ? body.code : null;
    this.details = Array.isArray(body?.details) ? body.details : [];
  }
}

export class LagoV2ResponseDecodeError extends Error {
  readonly status: number;
  constructor(
    readonly response: Response,
    readonly url: string,
    readonly body: string,
    readonly cause: unknown,
  ) {
    super("Could not decode API v2 response");
    this.name = "LagoV2ResponseDecodeError";
    this.status = response.status;
  }
}

export function encodePathSegment(value: unknown): string {
  if (value === undefined || value === null || String(value) === "") {
    throw new TypeError("Path identifiers must not be empty");
  }
  return encodeURIComponent(String(value)).replace(/\./g, "%2E");
}

function baseUrl(value = "https://api.getlago.com"): string {
  const url = value.replace(/\/+$/, "");
  return `${url.replace(/\/api\/v[12]$/, "")}/api/v2`;
}

function queryString(query: Record<string, unknown> = {}): string {
  const pairs = new URLSearchParams();
  const append = (key: string, value: unknown): void => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) {
      const name = key.endsWith("[]") ? key : `${key}[]`;
      for (const item of value) append(name, item);
    } else if (typeof value === "object") {
      for (const [child, item] of Object.entries(value)) {
        append(`${key}[${child}]`, item);
      }
    } else {
      pairs.append(key, String(value));
    }
  };
  for (const [key, value] of Object.entries(query)) append(key, value);
  return pairs.toString();
}

function mergeHeaders(...values: (HeadersInit | undefined)[]): Headers {
  const result = new Headers();
  for (const value of values) {
    new Headers(value).forEach((item, key) => result.set(key, item));
  }
  return result;
}

async function jsonOrText(response: Response, url: string): Promise<unknown> {
  const text = await response.text();
  if (!text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    if (response.ok) {
      throw new LagoV2ResponseDecodeError(response, url, text, error);
    }
    return text;
  }
}

type CancelToken = NonNullable<FullRequestParams["cancelToken"]>;

export class V2HttpClient<SecurityDataType = unknown> {
  public baseUrl: string;
  private securityData: SecurityDataType | null = null;
  private abortControllers = new Map<CancelToken, AbortController>();

  constructor(
    private readonly config: LagoClientV2Config<SecurityDataType> = {},
  ) {
    this.baseUrl = baseUrl(config.baseUrl);
  }

  public setSecurityData(data: SecurityDataType | null): void {
    this.securityData = data;
  }

  public abortRequest(token: CancelToken): void {
    this.abortControllers.get(token)?.abort();
    this.abortControllers.delete(token);
  }

  public async request<T = unknown, E = unknown>(
    {
      body,
      query,
      path,
      type: _type,
      baseUrl: overrideUrl,
      cancelToken,
      ...params
    }: FullRequestParams,
  ): Promise<HttpResponse<T, E>> {
    const defaults = this.config.baseApiParams ?? {};
    const secure = params.secure ?? defaults.secure;
    const security = secure && this.config.securityWorker
      ? await this.config.securityWorker(this.securityData) || {}
      : {};
    const options: RequestParams = { ...defaults, ...params, ...security };
    const headers = mergeHeaders(
      defaults.headers,
      params.headers,
      security.headers,
    );
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const queryPart = queryString(query);
    const url = `${overrideUrl ? baseUrl(overrideUrl) : this.baseUrl}${path}${
      queryPart ? `?${queryPart}` : ""
    }`;
    if (cancelToken !== undefined && !this.abortControllers.has(cancelToken)) {
      this.abortControllers.set(cancelToken, new AbortController());
    }
    const signal = cancelToken === undefined
      ? options.signal
      : this.abortControllers.get(cancelToken)?.signal;
    let lastRateLimitResponse: HttpResponse<unknown, unknown> | undefined;
    const baseFetch = this.config.customFetch ?? globalThis.fetch;
    const fetch = createRateLimitFetch(async (input, init) => {
      const response = await baseFetch(input, init);
      if (response.status === 429) {
        lastRateLimitResponse = Object.assign(response, {
          data: null,
          error: await jsonOrText(response, url),
        });
      }
      return response;
    }, this.config.rateLimitRetry);

    try {
      let response: Response;
      try {
        const { secure: _secure, format: _format, ...init } = options;
        response = await fetch(url, {
          redirect: "follow",
          ...init,
          headers,
          signal,
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch (error) {
        if (error instanceof LagoRateLimitError && lastRateLimitResponse) {
          throw new LagoV2RateLimitError(error, lastRateLimitResponse, url);
        }
        throw error;
      }
      const result = Object.assign(response, {
        data: null,
        error: null,
      }) as HttpResponse<T, E>;
      const format = options.format ?? "json";
      const value = !response.ok || format === "json"
        ? await jsonOrText(response, url)
        : await response[format]();
      if (!response.ok) {
        result.error = value as E;
        throw result;
      }
      result.data = value as T;
      return result;
    } finally {
      if (cancelToken !== undefined) this.abortControllers.delete(cancelToken);
    }
  }
}
