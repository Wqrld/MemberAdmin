/**
 * Ports: the interfaces the domain depends on, defined in terms the domain
 * cares about. Adapters (SMTP, Mollie, S3, LDAP) implement them and are wired
 * up once per process in each app's `src/bootstrap.ts`.
 *
 * This is what keeps "sign someone up for an activity" testable without a mail
 * server, and what makes replacing Mollie a one-file change.
 */
export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface OutboundEmail {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  attachments?: EmailAttachment[];
  /** Extra headers, e.g. List-Unsubscribe. */
  headers?: Record<string, string>;
  /** Association the mail is sent on behalf of; used for the From name. */
  fromName?: string;
}

export interface EmailPort {
  send(message: OutboundEmail): Promise<{ providerMessageId?: string }>;
}

export interface CreatePaymentRequest {
  amountCents: number;
  currency: string;
  description: string;
  redirectUrl: string;
  webhookUrl: string;
  /** Our payment id, echoed back by the provider. */
  reference: string;
  /** Set to collect a reusable mandate for recurring membership fees. */
  customerId?: string;
  sequenceType?: 'oneoff' | 'first' | 'recurring';
  mandateId?: string;
}

export interface ProviderPayment {
  providerPaymentId: string;
  status: 'PENDING' | 'AUTHORIZED' | 'PAID' | 'FAILED' | 'EXPIRED' | 'CANCELLED';
  checkoutUrl: string | null;
  method: string | null;
  amountCents: number;
  currency: string;
  paidAt: Date | null;
  failureReason: string | null;
  mandateId: string | null;
  customerId: string | null;
}

export interface ProviderRefund {
  providerRefundId: string;
  status: 'QUEUED' | 'PENDING' | 'PROCESSING' | 'REFUNDED' | 'FAILED' | 'CANCELED';
  amountCents: number;
  currency: string;
}

export interface PaymentPort {
  createPayment(request: CreatePaymentRequest): Promise<ProviderPayment>;
  getPayment(providerPaymentId: string): Promise<ProviderPayment>;
  createCustomer(input: { name: string; email: string }): Promise<{ customerId: string }>;
  createRefund(input: {
    providerPaymentId: string;
    amountCents: number;
    currency: string;
    description?: string;
  }): Promise<{ providerRefundId: string }>;
  /** All refunds of a payment with their provider-side status. */
  listRefunds(providerPaymentId: string): Promise<ProviderRefund[]>;
}

export interface StoragePort {
  put(input: { key: string; body: Buffer; contentType: string; isPublic: boolean }): Promise<void>;
  /** Short-lived download URL for private objects (exports, member photos). */
  signedUrl(key: string, expiresInSeconds: number): Promise<string>;
  publicUrl(key: string): string;
  delete(key: string): Promise<void>;
  /** Reads an object back. Used by the API's own `/files` route on adapters
   * (like local disk) whose signed URL points back at us rather than the
   * storage provider directly. */
  get(key: string): Promise<Buffer>;
  /** Verifies a signed URL this adapter issued. Only adapters that serve
   * downloads through our own `/files` route implement this. */
  verifySignature?(key: string, expires: number, signature: string): boolean;
}

export interface VerificationRequest {
  studentNumber: string | null;
  email: string;
  firstName: string;
  lastName: string;
  /** Non-secret settings from `tenant_integrations.config`. */
  config: Record<string, unknown>;
  /** Decrypted credentials. Never logged. */
  secrets: Record<string, string>;
}

export interface VerificationResult {
  verified: boolean;
  /** Attributes worth keeping as evidence; must not include raw directory data. */
  evidence?: Record<string, unknown>;
  failureReason?: string;
}

/** External student-status check: LDAP query or association-supplied endpoint. */
export interface StudentVerificationPort {
  verify(request: VerificationRequest): Promise<VerificationResult>;
}

/** What a custom domain's DNS says; the answers are lists, empty when the record does not exist. */
export interface DnsPort {
  resolveTxt(name: string): Promise<string[]>;
  resolveCname(name: string): Promise<string[]>;
  /** A and AAAA records. */
  resolveAddresses(name: string): Promise<string[]>;
}

interface Registry {
  dns?: DnsPort;
  email?: EmailPort;
  payments?: PaymentPort;
  storage?: StoragePort;
  verification?: StudentVerificationPort;
}

import { NodeDnsAdapter } from '../adapters/node-dns';
import { guardedEmail, guardedPayments } from '../demo/guarded-ports';

const registry: Registry = {};

export function registerPorts(ports: Registry): void {
  Object.assign(registry, ports);
}

function required<K extends keyof Registry>(key: K): NonNullable<Registry[K]> {
  const port = registry[key];
  if (!port) {
    throw new Error(`No ${key} adapter registered. Call registerPorts() during process bootstrap.`);
  }
  return port as NonNullable<Registry[K]>;
}

export const ports = {
  /**
   * Email and payments are tenant-aware: for a public-demo tenant the real
   * adapter is never reached (mail goes to the Demo-mailbox, payments are
   * simulated). The tenant id is mandatory so no call site can forget.
   */
  email: (tenantId: string) => guardedEmail(required('email'), tenantId),
  payments: (tenantId: string) => guardedPayments(required('payments'), tenantId),
  storage: () => required('storage'),
  /** Defaults to the system resolver, so processes need not register it. */
  dns: (): DnsPort => registry.dns ?? (registry.dns = new NodeDnsAdapter()),
  verification: () => required('verification'),
};
