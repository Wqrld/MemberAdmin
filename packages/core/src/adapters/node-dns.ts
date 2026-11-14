import { Resolver } from 'node:dns/promises';
import type { DnsPort } from '../ports';
import { UpstreamError } from '../errors';

const TIMEOUT_MS = 4000;
/** Answers that mean "no such record", as opposed to "DNS is broken". */
const NO_RECORD = new Set(['ENODATA', 'ENOTFOUND', 'NXDOMAIN']);

/**
 * DNS lookups through the system resolver, with a short timeout.
 *
 * A missing record is an empty answer; any other failure (timeout, SERVFAIL)
 * throws, so callers can tell "not published yet" from "could not check".
 */
export class NodeDnsAdapter implements DnsPort {
  private readonly resolver = new Resolver({ timeout: TIMEOUT_MS, tries: 2 });

  async resolveTxt(name: string): Promise<string[]> {
    const records = await this.query(() => this.resolver.resolveTxt(name));
    // A TXT record can be split into several strings; they form one value.
    return records.map((chunks) => chunks.join(''));
  }

  resolveCname(name: string): Promise<string[]> {
    return this.query(() => this.resolver.resolveCname(name));
  }

  async resolveAddresses(name: string): Promise<string[]> {
    const [v4, v6] = await Promise.all([
      this.query(() => this.resolver.resolve4(name)),
      this.query(() => this.resolver.resolve6(name)),
    ]);
    return [...v4, ...v6];
  }

  private async query<T>(run: () => Promise<T[]>): Promise<T[]> {
    try {
      return await run();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code && NO_RECORD.has(code)) return [];
      throw new UpstreamError('dns', 'DNS lookup failed', error);
    }
  }
}
