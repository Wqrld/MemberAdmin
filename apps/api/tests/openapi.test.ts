import { API_VERSIONS, EVENT_TYPES } from '@memberadmin/contracts';
import { describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from '../src/openapi/build';
import { PUBLIC_OPERATIONS } from '../src/modules/public-api.operations';

type Json = Record<string, any>;

describe('OpenAPI 3.1 document', () => {
  const doc = buildOpenApiDocument() as Json;
  const wire = JSON.parse(JSON.stringify(doc)) as Json;

  it('is a valid-shaped 3.1 document with auth, versioning and webhooks', () => {
    expect(wire.openapi).toBe('3.1.0');
    expect(wire.info.version).toBe(API_VERSIONS.at(-1));
    expect(wire.components.securitySchemes.bearerAuth).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
    expect(wire.components.parameters.ApiVersion.name).toBe('Api-Version');
    expect(wire.components.parameters.IdempotencyKey.name).toBe('Idempotency-Key');
    expect(wire.webhooks.event.post.description).toContain('membership.changed');
    for (const type of EVENT_TYPES) expect(wire.webhooks.event.post.description).toContain(type);
  });

  it('documents every router operation exactly once', () => {
    for (const op of PUBLIC_OPERATIONS) {
      const path = op.path.replace(/:([A-Za-z]+)/g, '{$1}');
      const item = wire.paths[path]?.[op.method];
      expect(item, `${op.method} ${path}`).toBeTruthy();
      expect(item.operationId).toBe(op.operationId);
      expect(item.responses[String(op.status)]).toBeTruthy();
      expect(item.responses['401']).toBeTruthy();
      expect(item['x-required-scope']).toBe(op.permission);
      expect(
        item.parameters.some((p: Json) => p.$ref === '#/components/parameters/ApiVersion'),
      ).toBe(true);
    }
    const ids = PUBLIC_OPERATIONS.map((o) => o.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    const mvp = [
      '/persons',
      '/persons/{id}',
      '/persons/{id}/memberships',
      '/persons/{id}/group-memberships',
      '/persons/{id}/consents',
      '/persons/{id}/mandates',
      '/membership-types',
      '/groups',
      '/groups/{id}/members',
      '/applications',
      '/applications/{id}/approve',
      '/applications/{id}/reject',
      '/invoices',
      '/payments',
    ];
    for (const path of mvp) expect(Object.keys(wire.paths)).toContain(path);
  });

  it('mandatory idempotency is visible on money endpoints and pagination/filter params exist', () => {
    expect(wire.paths['/applications/{id}/approve'].post['x-idempotency']).toBe('required');
    expect(wire.paths['/persons/{id}/memberships'].post['x-idempotency']).toBe('required');
    const names = wire.paths['/persons'].get.parameters.map((p: Json) => p.name);
    for (const n of ['cursor', 'limit', 'filter', 'as_of', 'fields', 'expand'])
      expect(names).toContain(n);
    const limit = wire.paths['/persons'].get.parameters.find((p: Json) => p.name === 'limit');
    expect(limit.required).toBe(false);
  });

  it('every $ref resolves and the schemas never leak internal fields', () => {
    const text = JSON.stringify(wire);
    for (const [, ref] of text.matchAll(/"\$ref":"#\/([^"]+)"/g)) {
      let cur: any = wire;
      for (const part of ref!.split('/'))
        cur = Array.isArray(cur) ? cur[Number(part)] : cur?.[part];
      expect(cur, ref).toBeTruthy();
    }
    const person = Object.keys(wire.components.schemas.Person.properties);
    for (const forbidden of [
      'internalNotes',
      'ibanEncrypted',
      'iban',
      'tenantId',
      'passwordHash',
    ]) {
      expect(person).not.toContain(forbidden);
    }
    expect(Object.keys(wire.components.schemas.Invoice.properties)).not.toContain('payToken');
    expect(Object.keys(wire.components.schemas.Payment.properties)).not.toContain('checkoutUrl');
  });
});
