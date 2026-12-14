import { randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { TEMPLATE_DEFINITIONS } from '../src/email/defaults';
import { findPlaceholders, renderPlaceholders } from '../src/email/template-engine';
import { renderTemplate } from '../src/email/templates';
import { renderCampaignMail, unknownCampaignVariables } from '../src/services/campaign-service';
import {
  signUnsubscribeToken,
  verifyUnsubscribeToken,
} from '../src/services/email-deliverability-service';
import { unsubscribeTokenParamSchema } from '@memberadmin/contracts';
import { resetEnvCache } from '../src/config/env';

describe('placeholder rendering', () => {
  it('escapes values in HTML but not in plain text', () => {
    const vars = { first_name: '<script>alert("x")</script>' };
    expect(renderPlaceholders('Hi {{first_name}}', vars, { html: true })).toBe(
      'Hi &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;',
    );
    expect(renderPlaceholders('Hi {{first_name}}', vars, { html: false })).toContain('<script>');
  });

  it('reaches camelCase variables by their snake_case name and blanks unknown ones', () => {
    expect(
      renderPlaceholders(
        '{{first_name}}|{{firstName}}|{{nope}}',
        { firstName: 'Anna' },
        { html: true },
      ),
    ).toBe('Anna|Anna|');
  });

  it('supports nested if/else blocks', () => {
    const t =
      '{{#if approved}}yes{{#if note}}+{{note}}{{/if}}{{else}}no{{#if note}}-{{note}}{{/if}}{{/if}}';
    expect(renderPlaceholders(t, { approved: true, note: 'n' }, { html: true })).toBe('yes+n');
    expect(renderPlaceholders(t, { approved: false, note: 'n' }, { html: true })).toBe('no-n');
    expect(renderPlaceholders(t, { approved: false }, { html: true })).toBe('no');
  });

  it('lists the placeholders a text uses, without control words', () => {
    expect(findPlaceholders('{{#if a_b}}{{c}}{{else}}{{firstName}}{{/if}}').sort()).toEqual([
      'a_b',
      'c',
      'first_name',
    ]);
    expect(unknownCampaignVariables('Hi {{first_name}} {{bogus}}', '{{open_amount}}')).toEqual([
      'bogus',
    ]);
  });
});

describe('system templates', () => {
  const ctx = { tenantName: 'Club <1>', primaryColor: '#123456', appUrl: 'https://club.test' };

  it('renders every default in both languages without leftover placeholders', () => {
    for (const key of Object.keys(TEMPLATE_DEFINITIONS) as Array<
      keyof typeof TEMPLATE_DEFINITIONS
    >) {
      for (const locale of ['en', 'nl'] as const) {
        const vars = Object.fromEntries(
          TEMPLATE_DEFINITIONS[key].variables.map((v) => [v.name, `<${v.name}>`]),
        );
        const mail = renderTemplate(key, ctx, vars, { locale });
        expect(mail.subject + mail.html).not.toMatch(/\{\{|\}\}/);
        expect(mail.html).not.toContain(`<${TEMPLATE_DEFINITIONS[key].variables[0]?.name}>`);
      }
    }
  });

  it('uses the Dutch variant for nl locales and an override when present', () => {
    expect(
      renderTemplate('payment.receipt', ctx, { amount: '1', description: 'x' }, { locale: 'nl-NL' })
        .subject,
    ).toBe('Betaling ontvangen');
    const mail = renderTemplate(
      'payment.receipt',
      ctx,
      { amount: '1', description: 'x' },
      {
        locale: 'nl',
        overrides: {
          nl: {
            subject: 'Ontvangen bij {{association_name}}',
            heading: '',
            bodyHtml: '<p>{{amount}}</p>',
          },
        },
      },
    );
    expect(mail.subject).toBe('Ontvangen bij Club <1>');
    expect(mail.html).toContain('<p>1</p>');
    expect(mail.html).toContain('Bedankt voor je betaling'); // empty heading falls back
  });
});

describe('campaign mail', () => {
  it('escapes member data, keeps author markup and adds one-click headers', () => {
    const mail = renderCampaignMail(
      {
        subject: 'Hi {{first_name}}\r\nBcc: x@y.z',
        bodyHtml: '<p>{{first_name}}</p>',
        bodyText: null,
      },
      { first_name: '<b>Eve</b>', association_name: 'Club', unsubscribe_url: 'https://x.test/u/1' },
      'en',
    );
    expect(mail.html).toContain('&lt;b&gt;Eve&lt;/b&gt;</p>');
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.headers['List-Unsubscribe']).toBe('<https://x.test/u/1>');
    expect(mail.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  });
});

describe('unsubscribe tokens', () => {
  beforeAll(() => {
    process.env.ENCRYPTION_KEY = randomBytes(32).toString('base64');
    resetEnvCache();
  });

  it('produces links the unsubscribe route accepts, even for long addresses', () => {
    const tenant = '11111111-1111-1111-1111-111111111111';
    const message = '22222222-2222-2222-2222-222222222222';
    for (const email of [
      'a@b.nl',
      'e2e-mail1-mailmw07b0qs0@e2e.test',
      `${'long.local.part.'.repeat(8)}x@association.example`,
    ]) {
      const token = signUnsubscribeToken(tenant, email, message);
      expect(unsubscribeTokenParamSchema.safeParse({ token }).success, email).toBe(true);
    }
  });

  it('round-trips and rejects tampering', () => {
    const token = signUnsubscribeToken('11111111-1111-1111-1111-111111111111', 'A@B.test', 'm1');
    expect(verifyUnsubscribeToken(token)).toEqual({
      t: '11111111-1111-1111-1111-111111111111',
      e: 'a@b.test',
      m: 'm1',
    });
    const [body, sig] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ t: '11111111-1111-1111-1111-111111111111', e: 'victim@b.test' }),
    ).toString('base64url');
    expect(verifyUnsubscribeToken(`${forged}.${sig}`)).toBeNull();
    expect(verifyUnsubscribeToken(`${body}.AAAA`)).toBeNull();
    expect(verifyUnsubscribeToken('garbage')).toBeNull();
  });
});
