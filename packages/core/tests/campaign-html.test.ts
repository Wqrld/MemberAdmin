import { describe, expect, it } from 'vitest';
import {
  campaignHtmlToText,
  contrastText,
  emailizeCampaignHtml,
  isEmptyCampaignHtml,
  sanitizeCampaignHtml,
} from '../src/email/campaign-html';
import { renderCampaignMail } from '../src/services/campaign-service';

const brand = { primaryColor: '#123456', logoUrl: null, baseUrl: 'https://club.example.org' };

describe('sanitizeCampaignHtml', () => {
  it('keeps what the editor produces', () => {
    const html =
      '<h2>News</h2><p><strong>Bold</strong>, <em>it</em>, <u>u</u>, <s>s</s><br>next</p>' +
      '<ul><li><p>one</p></li></ul><ol><li><p>two</p></li></ol><blockquote><p>q</p></blockquote><hr>' +
      '<p><a href="https://x.test/a">link</a> <span data-variable="first_name">{{first_name}}</span></p>' +
      '<a data-type="button" href="{{portal_url}}">Pay now</a>' +
      '<img src="/api/files/public/email_attachment%2Fabc%2Fa.png" alt="Team" width="300">';
    const out = sanitizeCampaignHtml(html);
    // Same content; sanitize-html only normalises void tags and attribute order.
    const norm = (v: string) =>
      v
        .replace(/ \/>/g, '>')
        .replace(/<a href="([^"]*)" data-type="button">/g, '<a data-type="button" href="$1">');
    expect(norm(out)).toBe(html);
  });

  it('removes script, handlers, styles, forms and unsafe links', () => {
    const out = sanitizeCampaignHtml(
      '<p onclick="x()" style="color:red">hi<script>alert(1)</script></p>' +
        '<a href="javascript:alert(1)">bad</a><a href="//evil.test">proto</a>' +
        '<form><input name="pw"></form><iframe src="https://e.test"></iframe>' +
        '<img src="http://insecure.test/x.png"><img src="data:image/png;base64,AAA">' +
        '<style>p{}</style><div class="x"><p>kept</p></div>',
    );
    expect(out).not.toMatch(/script|onclick|style=|javascript|evil|<form|<input|<iframe|<img|<div/);
    expect(out).toContain('<p>hi</p>');
    expect(out).toContain('<p>kept</p>');
    expect(out).toContain('<a>bad</a>');
  });

  it('demotes h1 and caps image width', () => {
    expect(sanitizeCampaignHtml('<h1>T</h1>')).toBe('<h2>T</h2>');
    expect(sanitizeCampaignHtml('<img src="https://x.test/a.png" alt="" width="2000">')).toContain(
      'width="504"',
    );
  });

  it('is idempotent', () => {
    const once = sanitizeCampaignHtml('<p>a <b>b</b> <a href="mailto:x@y.z">m</a></p><h4>h</h4>');
    expect(sanitizeCampaignHtml(once)).toBe(once);
  });

  it('knows an empty body', () => {
    expect(isEmptyCampaignHtml('<p></p><p>&nbsp;</p>')).toBe(true);
    expect(isEmptyCampaignHtml('<p>x</p>')).toBe(false);
    expect(isEmptyCampaignHtml('<img src="https://x.test/a.png" alt="">')).toBe(false);
  });
});

describe('emailizeCampaignHtml', () => {
  it('inlines styles, absolutises URLs and builds a table button', () => {
    const out = emailizeCampaignHtml(
      '<p>Hi <a href="https://x.test">x</a></p><img src="/api/files/public/k.png" alt="a">' +
        '<a data-type="button" href="https://club.example.org/pay">Pay now</a>',
      brand,
    );
    expect(out).toMatch(/<p style="[^"]*font-size:16px/);
    expect(out).toContain('src="https://club.example.org/api/files/public/k.png"');
    expect(out).toMatch(
      /<table role="presentation"[^>]*>.*bgcolor="#123456".*href="https:\/\/club.example.org\/pay".*Pay now/s,
    );
    expect(out).toContain('color:#123456');
  });

  it('unwraps the paragraph the editor puts in each list item', () => {
    const out = emailizeCampaignHtml('<ul><li><p>a</p></li><li><p>b</p></li></ul>', brand);
    expect(out).toMatch(/<li style="[^"]*">a<\/li>/);
    expect(out).not.toMatch(/<li[^>]*><p/);
  });

  it('drops a button whose target did not survive', () => {
    const out = emailizeCampaignHtml('<a data-type="button" href="nope">Go</a>', brand);
    expect(out).not.toContain('<table');
    expect(out).toContain('Go');
  });

  it('picks readable button text', () => {
    expect(contrastText('#ffffff')).toBe('#111827');
    expect(contrastText('#1d4ed8')).toBe('#ffffff');
    expect(contrastText('#fe0')).toBe('#111827');
  });
});

describe('campaignHtmlToText', () => {
  it('keeps links, buttons and lists readable', () => {
    const text = campaignHtmlToText(
      '<h2>News</h2><p>See <a href="https://x.test">site</a> &amp; more</p><ul><li><p>a</p></li></ul>' +
        '<a data-type="button" href="https://x.test/pay">Pay</a>',
    );
    expect(text).toContain('News');
    expect(text).toContain('site (https://x.test) & more');
    expect(text).toContain('- a');
    expect(text).toContain('Pay: https://x.test/pay');
  });
});

describe('renderCampaignMail', () => {
  const vars = {
    first_name: '<img src=x onerror=alert(1)>',
    association_name: 'Club',
    portal_url: 'https://club.example.org',
    unsubscribe_url: 'https://club.example.org/api/email/unsubscribe/t',
  };

  it('merges, sanitises and wraps in the branded layout', () => {
    const mail = renderCampaignMail(
      {
        subject: 'Hi {{first_name}}',
        bodyHtml:
          '<p>Hello <span data-variable="first_name">{{first_name}}</span></p><a data-type="button" href="{{portal_url}}">Portal</a>',
        bodyText: null,
      },
      vars,
      'nl',
      brand,
    );
    expect(mail.html).not.toContain('<img src=x');
    expect(mail.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(mail.html).toContain('href="https://club.example.org"');
    expect(mail.html).toContain('Afmelden voor nieuwsbrieven');
    expect(mail.html).toContain('background:#123456');
    expect(mail.text).toContain('Portal: https://club.example.org');
    expect(mail.text).toContain('https://club.example.org/api/email/unsubscribe/t');
  });

  it('cannot be tricked into a javascript link by a merge value', () => {
    const mail = renderCampaignMail(
      { subject: 's', bodyHtml: '<p><a href="{{first_name}}">x</a></p>', bodyText: null },
      { ...vars, first_name: 'javascript:alert(1)' },
      'en',
      brand,
    );
    expect(mail.html).not.toContain('javascript:');
  });
});
