import { Api } from "../openapi/v2.ts";
import type { LagoClientV2Config } from "./http_client.ts";

export const ClientV2 = (
  apiKey: string,
  apiConfig?: LagoClientV2Config<string>,
) => {
  const api = new Api<string>({
    securityWorker: (key) =>
      key ? { headers: { Authorization: `Bearer ${key}` } } : {},
    ...apiConfig,
  });
  api.setSecurityData(apiKey);
  return api;
};

export {
  LagoV2RateLimitError,
  LagoV2ResponseDecodeError,
} from "./http_client.ts";
export type { LagoClientV2Config, V2ErrorDetail } from "./http_client.ts";
