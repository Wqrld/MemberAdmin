import { describe, expect, it } from 'vitest';
import { sanitizeFrameAncestors } from '../src/services/signup-form-service';

describe('sanitizeFrameAncestors', () => {
  it("is just 'self' without origins", () => {
    expect(sanitizeFrameAncestors([])).toBe("'self'");
  });
  it('keeps valid origins and dedupes', () => {
    expect(
      sanitizeFrameAncestors(['https://a.example', 'https://a.example', 'http://localhost:3000']),
    ).toBe("'self' https://a.example http://localhost:3000");
  });
  it.each([
    'https://a.example; script-src *',
    'https://a.example/path',
    'https://user@a.example',
    'https://*.example',
    '*',
    'javascript:alert(1)',
    'https://a.example https://b.example',
    'https://a.example\r\nX-Evil: 1',
    '',
  ])('drops %j', (bad) => {
    expect(sanitizeFrameAncestors([bad, 'https://ok.example'])).toBe("'self' https://ok.example");
  });
});
