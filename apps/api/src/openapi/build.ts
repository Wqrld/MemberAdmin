import {
  API_VERSIONS,
  API_VERSION_CHANGES,
  EVENT_ALIASES,
  EVENT_DESCRIPTIONS,
  EVENT_TYPES,
  LATEST_API_VERSION,
  apiErrorSchema,
  applicationDtoSchema,
  consentDtoSchema,
  groupDtoSchema,
  groupMembershipDtoSchema,
  invoiceDtoSchema,
  mandateDtoSchema,
  membershipDtoSchema,
  membershipTypeDtoSchema,
  paymentDtoSchema,
  personDtoSchema,
} from '@memberadmin/contracts';
import { ZodDefault, ZodOptional, type ZodObject, type ZodRawShape, type ZodTypeAny } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { PUBLIC_OPERATIONS, type PublicOperation } from '../modules/public-api.operations';

type Json = Record<string, unknown>;

/** Schemas that become reusable `components.schemas` entries. */
const NAMED: Record<string, ZodTypeAny> = {
  Person: personDtoSchema,
  Membership: membershipDtoSchema,
  GroupMembership: groupMembershipDtoSchema,
  Consent: consentDtoSchema,
  Mandate: mandateDtoSchema,
  MembershipType: membershipTypeDtoSchema,
  Group: groupDtoSchema,
  Application: applicationDtoSchema,
  Invoice: invoiceDtoSchema,
  Payment: paymentDtoSchema,
  ErrorResponse: apiErrorSchema,
};

const DESCRIPTION = `
Public API of the association platform. Every association has its own host
(\`https://<association>.<domain>/api/v1\`); API keys belong to one association.

## Authentication
\`Authorization: Bearer ma_...\`. Keys carry scopes (permissions), optionally a role
(whose permissions apply as well) and optionally a list of membership types: such a key only
sees persons holding one of them (applications: applied for one of them). A missing permission
returns 403 \`missing_permission\`; a person outside the key's membership types returns 404.

## Versioning
Date-based. Send \`Api-Version: ${LATEST_API_VERSION}\` to pick a version for one request; without it the version
pinned on the API key applies (keys created before pinning use the oldest version). The version in effect is
echoed in the \`Api-Version\` response header. Supported: ${API_VERSIONS.join(', ')}. Additive changes (new fields,
endpoints, event types) are not versioned: ignore unknown fields.

Changelog:
${API_VERSION_CHANGES.map((c) => `- ${c.version}${c.breaking ? ' (breaking)' : ''}: ${c.summary}`).join('\n')}

## Idempotency
POSTs accept \`Idempotency-Key\` (8-120 chars of \`A-Za-z0-9._~:-\`). The first 2xx response is stored for 24 hours and
replayed (\`Idempotent-Replayed: true\`) for the same key and request; the same key with a different request is
422 \`idempotency_key_reuse\`. The header is mandatory where money is created (starting a membership, approving an
application, creating a person with a membership type): 400 \`idempotency_key_required\` without it.

## Pagination
Cursor based: \`limit\` (1-100, default 25) and \`cursor\`; lists return \`{ items, nextCursor }\` and \`nextCursor\`
is null on the last page.

## Filtering, sparse fieldsets, expansion
\`GET /persons\` accepts \`filter\` (url-encoded JSON in the member filter language) and \`as_of\` (date). Most reads accept
\`fields=a,b\` (top-level properties; \`id\` is always included) and \`expand=a,b\` (inline related resources).

## Errors
\`{ "error": { "code", "message", "details?", "requestId" } }\`. 429 includes \`Retry-After\`.

## Webhooks
Configure endpoints in the association settings (or \`/api/webhooks\`). Deliveries are signed:
\`X-MemberAdmin-Signature: t=<unix>,v1=<hex>\`, HMAC-SHA256 over \`<t>.<raw body>\` with the endpoint secret.
See the \`webhooks\` section for the envelope and docs/public-api.md for the event catalogue.
`.trim();

export function buildOpenApiDocument(): Json {
  const schemas: Record<string, Json> = {};

  const convert = (schema: ZodTypeAny): Json => {
    const out = zodToJsonSchema(schema, {
      target: 'jsonSchema2019-09',
      $refStrategy: 'root',
      definitionPath: 'schemas',
      basePath: ['#', 'components'],
      definitions: NAMED,
      pipeStrategy: 'input',
      errorMessages: false,
    }) as Json;
    const found = out.schemas as Record<string, Json> | undefined;
    if (found) Object.assign(schemas, found);
    delete out.schemas;
    delete out.$schema;
    return out;
  };

  /** Inline conversion for requests: no cross-references into the response models. */
  const inline = (schema: ZodTypeAny): Json => {
    const out = zodToJsonSchema(schema, {
      target: 'jsonSchema2019-09',
      $refStrategy: 'none',
      pipeStrategy: 'input',
    }) as Json;
    delete out.$schema;
    return out;
  };

  // Make sure every named schema is emitted even when only referenced indirectly.
  for (const [name, schema] of Object.entries(NAMED)) {
    schemas[name] = { ...convert(schema) };
  }
  const paths: Record<string, Json> = {};
  for (const op of PUBLIC_OPERATIONS) {
    const path = op.path.replace(/:([A-Za-z]+)/g, '{$1}');
    paths[path] ??= {};
    paths[path]![op.method] = operationObject(op, convert, inline);
  }

  schemas.WebhookEnvelope = {
    type: 'object',
    required: ['id', 'type', 'tenantId', 'occurredAt', 'data'],
    properties: {
      id: { type: 'string', format: 'uuid', description: 'Event id; stable across redeliveries.' },
      type: { type: 'string', enum: [...EVENT_TYPES] },
      tenantId: { type: 'string', format: 'uuid' },
      occurredAt: { type: 'string', format: 'date-time' },
      data: { type: 'object', additionalProperties: true },
    },
  };

  return {
    openapi: '3.1.0',
    info: {
      title: 'Association platform public API',
      version: LATEST_API_VERSION,
      description: DESCRIPTION,
    },
    servers: [{ url: '/api/v1', description: 'Relative to the association host' }],
    security: [{ bearerAuth: [] }],
    tags: [...new Set(PUBLIC_OPERATIONS.map((op) => op.tag))].map((name) => ({ name })),
    paths,
    webhooks: {
      event: {
        post: {
          summary: 'Event delivery',
          description: `Sent to your endpoint for subscribed event types. Respond 2xx within 10 seconds; failures are retried with exponential backoff (8 attempts). Event types: ${EVENT_TYPES.map(
            (t) =>
              `\`${t}\`${EVENT_DESCRIPTIONS[t] ? ` (${EVENT_DESCRIPTIONS[t]})` : ''}${
                EVENT_ALIASES[t]
                  ? ` also as ${EVENT_ALIASES[t]!.map((a) => `\`${a}\``).join(', ')}`
                  : ''
              }`,
          ).join('; ')}.`,
          parameters: [
            header('X-MemberAdmin-Signature', 'Signature `t=<unix>,v1=<hex>`.', true),
            header('X-MemberAdmin-Event', 'The event type.', true),
            header('X-MemberAdmin-Delivery', 'Delivery id.', true),
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/WebhookEnvelope' } },
            },
          },
          responses: { '2XX': { description: 'Acknowledged' } },
        },
      },
    },
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'API key (`ma_...`) created under Settings > API keys.',
        },
      },
      parameters: {
        ApiVersion: {
          name: 'Api-Version',
          in: 'header',
          required: false,
          description: `Date-based API version; defaults to the version pinned on the key. Supported: ${API_VERSIONS.join(', ')}.`,
          schema: { type: 'string', enum: [...API_VERSIONS] },
        },
        IdempotencyKey: {
          name: 'Idempotency-Key',
          in: 'header',
          required: false,
          description: 'Makes retries of this POST safe; 8-120 characters of `A-Za-z0-9._~:-`.',
          schema: {
            type: 'string',
            minLength: 8,
            maxLength: 120,
            pattern: '^[A-Za-z0-9._~:-]{8,120}$',
          },
        },
      },
      responses: {
        Error: {
          description: 'Error',
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } },
          },
        },
      },
      schemas,
    },
  };
}

function header(name: string, description: string, required: boolean): Json {
  return { name, in: 'header', required, description, schema: { type: 'string' } };
}

function operationObject(
  op: PublicOperation,
  convert: (s: ZodTypeAny) => Json,
  inline: (s: ZodTypeAny) => Json,
): Json {
  const parameters: Json[] = [{ $ref: '#/components/parameters/ApiVersion' }];
  if (op.method === 'post' || op.method === 'patch') {
    parameters.push({ $ref: '#/components/parameters/IdempotencyKey' });
  }

  if (op.params) {
    const shape = (op.params as ZodObject<ZodRawShape>).shape;
    for (const [name, schema] of Object.entries(shape)) {
      parameters.push({ name, in: 'path', required: true, schema: inline(schema) });
    }
  }
  if (op.query) {
    const shape = (op.query as ZodObject<ZodRawShape>).shape;
    for (const [name, schema] of Object.entries(shape)) {
      parameters.push(queryParameter(name, schema, inline));
    }
  }

  const idemNote =
    op.idempotency === 'required'
      ? ' **Idempotency-Key is mandatory.**'
      : op.idempotency === 'required-if-tier'
        ? ' **Idempotency-Key is mandatory when `tierId` is given.**'
        : '';

  const responses: Record<string, Json> = {
    [String(op.status)]: {
      description: 'Success',
      content: { 'application/json': { schema: convert(op.response) } },
    },
    '400': errorRef('Validation failed or unsupported Api-Version'),
    '401': errorRef('Missing or invalid API key'),
    '403': errorRef('The key lacks the required permission'),
    '429': errorRef('Rate limit exceeded; see Retry-After'),
  };
  if (op.params) responses['404'] = errorRef("Not found (or outside the key's membership types)");
  if (op.method !== 'get') {
    responses['409'] = errorRef(
      'Conflict (state does not allow this, or a request with this Idempotency-Key is in flight)',
    );
    responses['422'] = errorRef('Idempotency-Key reused with a different request');
  }

  const result: Json = {
    operationId: op.operationId,
    tags: [op.tag],
    summary: op.summary,
    description:
      `${op.description ?? ''}${idemNote}\n\nRequired permission: \`${op.permission}\`.`.trim(),
    'x-required-scope': op.permission,
    'x-idempotency': op.idempotency,
    security: [{ bearerAuth: [] }],
    parameters,
    responses,
  };
  if (op.deprecated) result.deprecated = true;
  if (op.body) {
    result.requestBody = {
      required: true,
      content: { 'application/json': { schema: inline(op.body) } },
    };
  }
  return result;
}

function errorRef(description: string): Json {
  return {
    description,
    content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
  };
}

const QUERY_DESCRIPTIONS: Record<string, string> = {
  cursor: 'Opaque cursor from `nextCursor` of the previous page.',
  limit: 'Page size, 1-100.',
  fields: 'Comma-separated top-level properties to return; `id` is always included.',
  expand: 'Comma-separated related resources to inline.',
  filter: 'Url-encoded JSON in the member filter language (docs/filter-language.md).',
  as_of:
    'Evaluate status, group and membership-type membership as they were on this date (YYYY-MM-DD).',
};

function queryParameter(name: string, schema: ZodTypeAny, convert: (s: ZodTypeAny) => Json): Json {
  const optional = schema.isOptional();
  let base = schema;
  let defaultValue: unknown;
  for (;;) {
    if (base instanceof ZodOptional) base = base.unwrap();
    else if (base instanceof ZodDefault) {
      defaultValue = base._def.defaultValue();
      base = base._def.innerType;
    } else break;
  }
  let converted: Json;
  if (name === 'filter') converted = { type: 'string', contentMediaType: 'application/json' };
  else if (name === 'fields' || name === 'expand') converted = { type: 'string' };
  else if (name === 'as_of') converted = { type: 'string', format: 'date' };
  else converted = convert(base);
  if (defaultValue !== undefined) converted = { ...converted, default: defaultValue };
  const hasDefault = defaultValue !== undefined;
  return {
    name,
    in: 'query',
    required: !optional && !hasDefault,
    ...(QUERY_DESCRIPTIONS[name] ? { description: QUERY_DESCRIPTIONS[name] } : {}),
    schema: converted,
  };
}
