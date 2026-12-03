// swagger-typescript-api generates the models and endpoint methods. The shared
// v2 transport handles query encoding, retries, and empty response bodies.
// deno-lint-ignore-file no-explicit-any
import { parse } from "https://deno.land/std@0.196.0/yaml/mod.ts";

const revision = "da58e617cebd16c790cca833e5cf697eaa36a08a";
const url =
  `https://raw.githubusercontent.com/getlago/lago-openapi/${revision}/openapi-v2.yaml`;
const response = Deno.args[0] ? null : await fetch(url);
if (response && !response.ok) {
  throw new Error(`OpenAPI download failed: ${response.status}`);
}
const source = Deno.args[0]
  ? await Deno.readTextFile(Deno.args[0])
  : await response!.text();
const specification = parse(source) as any;
const schemas = specification.components.schemas;

// Contract code is required by the deployed API but missing from this revision
// of OpenAPI. Keep this correction local to v2 generation.
const code = {
  type: "string",
  description: "Contract code. Required when creating a contract.",
  example: "default",
};
schemas.ContractBaseInput.properties.code = code;
schemas.ContractCreateInput.properties.contract.allOf.push({
  type: "object",
  properties: { code },
  required: ["code"],
});
schemas.ContractObject.properties.code = {
  ...code,
  type: ["string", "null"],
  description: "Contract code. Older contracts can have a null code.",
};
schemas.ContractObject.required.push("code");
// Every documented contract member route uses ContractLookup, including
// applied cards, phases, and current usage. Disambiguation remains optional.
for (
  const [path, item] of Object.entries(specification.paths) as [string, any][]
) {
  if (!path.startsWith("/contracts/{")) continue;
  for (const operation of Object.values(item) as any[]) {
    if (!operation.operationId) continue;
    operation.parameters ??= [];
    if (
      !operation.parameters.some((parameter: any) =>
        parameter.name === "contract_code"
      )
    ) {
      operation.parameters.push({
        name: "contract_code",
        in: "query",
        schema: { type: "string" },
      });
    }
  }
}

// The generator renders `not` as `any & {...}`, erasing the useful field types.
// Render the normal object, then express these forbidden properties as never.
const forbidden = new Map<string, string>();
for (
  const name of ["RatePropertiesInput", "RatePropertiesObject", "RateTierInput"]
) {
  const schema = schemas[name];
  if (schema.not?.required?.length !== 1) {
    throw new Error(`Unexpected not schema: ${name}`);
  }
  forbidden.set(name, schema.not.required[0]);
  delete schema.not;
  if (name.startsWith("RateProperties")) schema.additionalProperties = true;
}

const temporary = await Deno.makeTempFile({ suffix: ".json" });
await Deno.mkdir("openapi", { recursive: true });
try {
  await Deno.writeTextFile(temporary, JSON.stringify(specification));
  const generated = await new Deno.Command("npx", {
    args: [
      "-y",
      "swagger-typescript-api@13.0.2",
      "-p",
      temporary,
      "--union-enums",
      "--module-name-first-tag",
      "-o",
      "./openapi",
      "-n",
      "v2.ts",
    ],
    stdout: "inherit",
    stderr: "inherit",
  }).output();
  if (!generated.success) throw new Error("v2 client generation failed");
} finally {
  await Deno.remove(temporary);
}

const path = "openapi/v2.ts";
let generated = await Deno.readTextFile(path);
const transport = generated.indexOf("export type QueryParamsType =");
const api = generated.indexOf("export class Api<");
if (transport < 0 || api < transport) {
  throw new Error("Unexpected generated client layout");
}
generated = `import { ContentType } from "./client.ts";
import type { RequestParams } from "./client.ts";
import { encodePathSegment, V2HttpClient } from "../v2/http_client.ts";
export type { ApiConfig, FullRequestParams, HttpResponse, RequestParams } from "./client.ts";
export const OPENAPI_REVISION = "${revision}";
` + generated.slice(0, transport) + generated.slice(api).replace(
  "extends HttpClient<SecurityDataType>",
  "extends V2HttpClient<SecurityDataType>",
);
generated = generated.replace(
  /path: `([^`]+)`/g,
  (_match, template) =>
    "path: `" +
    template.replace(/\$\{([^}]+)\}/g, (_part: string, id: string) => {
      if (!/^\w+$/.test(id)) {
        throw new Error(`Unexpected path identifier: ${id}`);
      }
      return "${encodePathSegment(" + id + ")}";
    }) + "`",
);
for (const [name, property] of forbidden) {
  const marker = `export interface ${name} {`;
  if (generated.split(marker).length !== 2) {
    throw new Error(`Unexpected generated schema: ${name}`);
  }
  generated = generated.replace(marker, `${marker}\n  ${property}?: never;`);
}
await Deno.writeTextFile(path, generated);

function resolve(schema: any): any {
  if (!schema) return {};
  if (schema.$ref) {
    return resolve(
      schema.$ref.slice(2).split("/").reduce(
        (value: any, key: string) => value[key],
        specification,
      ),
    );
  }
  if (!schema.allOf) return schema;
  const result = { ...schema, properties: {}, required: [] as string[] };
  delete result.allOf;
  for (const part of [...schema.allOf, { ...schema, allOf: undefined }]) {
    const value = resolve(part);
    Object.assign(result.properties, value.properties ?? {});
    result.required = [
      ...new Set([...result.required, ...(value.required ?? [])]),
    ];
  }
  return result;
}

function sample(raw: any): any {
  if (raw?.example !== undefined) return raw.example;
  const schema = resolve(raw);
  if (schema.example !== undefined) return schema.example;
  if (schema.anyOf || schema.oneOf) {
    return sample((schema.anyOf ?? schema.oneOf)[0]);
  }
  if (schema.enum) return schema.enum[0];
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (type === "array") {
    return Array.from(
      { length: schema.minItems ?? 0 },
      () => sample(schema.items),
    );
  }
  if (type === "object" || schema.properties) {
    const required = schema.required?.length
      ? schema.required
      : schema.minProperties
      ? Object.keys(schema.properties ?? {}).slice(0, schema.minProperties)
      : [];
    return Object.fromEntries(
      required.map((key: string) => [key, sample(schema.properties[key])]),
    );
  }
  return ({
    string: "example",
    integer: schema.minimum ?? 0,
    number: schema.minimum ?? 0,
    boolean: false,
    null: null,
  } as any)[type] ?? null;
}

const operations = [];
for (
  const [path, item] of Object.entries(specification.paths) as [string, any][]
) {
  for (const [method, operation] of Object.entries(item) as [string, any][]) {
    if (!operation.operationId) continue;
    const query: Record<string, unknown> = {};
    for (const raw of operation.parameters ?? []) {
      const parameter = resolve(raw);
      if (parameter.in !== "query") continue;
      if (parameter.name === "limit") query.limit = 2;
      if (parameter.name === "after") query.after = "cursor+/=";
      if (parameter.name === "include_total_count") {
        query.include_total_count = false;
      }
      if (parameter.name === "expands[]") {
        query[parameter.name] = [sample(parameter.schema.items)];
      }
      if (parameter.name === "contract_code") query.contract_code = "default";
    }
    const request = resolve(operation.requestBody);
    const success = resolve(operation.responses["200"]);
    operations.push({
      operationId: operation.operationId,
      group: operation.tags[0].replace(
        /_([a-z])/g,
        (_match: string, letter: string) => letter.toUpperCase(),
      ),
      method: method.toUpperCase(),
      path,
      query,
      body: request.content
        ? sample(request.content["application/json"].schema)
        : undefined,
      response: success.content
        ? sample(success.content["application/json"].schema)
        : null,
    });
  }
}
await Deno.writeTextFile(
  "openapi/v2_contracts.ts",
  `// HTTP contracts from OpenAPI ${revision}. Used only by tests.\nexport const contracts: { operationId: string; group: string; method: string; path: string; query: Record<string, unknown>; body?: unknown; response: unknown }[] = [\n${
    operations.map((operation) => JSON.stringify(operation)).join(",\n")
  }\n];\n`,
);
console.log(
  `Generated ${operations.length} v2 operations from OpenAPI ${revision}.`,
);
