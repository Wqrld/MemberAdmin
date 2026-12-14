import { forTenant, systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OutboundEmail } from '../../../packages/core/src/ports';

// Jobs are run by hand below. Keep them out of the real queue, where a
// running dev worker would race this test for them.
vi.mock('../../../packages/core/src/queue/queues', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  enqueue: vi.fn(async () => {}),
  enqueueBulk: vi.fn(async () => {}),
}));

const { registerPorts } = await import('../../../packages/core/src/ports');
const {
  createCampaign,
  deleteCampaign,
  duplicateCampaign,
  getCampaign,
  listCampaignMessages,
  scheduleCampaign,
  sendCampaign,
  sendCampaignTest,
  sendDueCampaigns,
  unscheduleCampaign,
  updateCampaign,
} = await import('../../../packages/core/src/services/campaign-service');
const { updatePreferences } =
  await import('../../../packages/core/src/services/notification-service');
const { createTestTenant, databaseReachable, registerTestPorts } =
  await import('../../../packages/core/tests/helpers/tenant');
const { processEmail } = await import('../src/processors/email.processor');

type TestTenant = Awaited<ReturnType<typeof createTestTenant>>;

const available = await databaseReachable();

describe.skipIf(!available)('campaign sending (V1)', () => {
  let t: TestTenant;
  const outbox: OutboundEmail[] = [];
  let failNext = 0;
  const stamp = Date.now();
  const email = (n: string) => `${n}-${stamp}@cv1.test`;
  let anna: string;
  let bram: string;

  beforeAll(async () => {
    registerTestPorts();
    registerPorts({
      email: {
        async send(message) {
          if (failNext > 0) {
            failNext--;
            throw new Error('smtp down');
          }
          outbox.push(message);
          return { providerMessageId: `cv1-${outbox.length}` };
        },
      },
    });
    t = await createTestTenant('cv1');
    anna = await t.createMember(email('anna'));
    bram = await t.createMember(email('bram'));
  });
  afterAll(async () => {
    await t?.cleanup();
  });
  beforeEach(() => {
    outbox.length = 0;
    failNext = 0;
  });

  const queued = (campaignId: string) =>
    forTenant(t.tenant.id).emailMessage.findMany({
      where: { campaignId, status: 'QUEUED' },
      select: { id: true },
    });

  async function runAll(campaignId: string) {
    for (const m of await queued(campaignId)) {
      await processEmail({ emailMessageId: m.id, tenantId: t.tenant.id });
    }
  }

  it('sanitises the body on save', async () => {
    const draft = await createCampaign(t.boardCtx, {
      subject: 'S',
      bodyHtml: '<p onclick="x()">Hi<script>alert(1)</script></p><iframe src="https://x"></iframe>',
      audience: { memberIds: [anna] },
      attachmentFileIds: [],
    });
    expect((await getCampaign(t.boardCtx, draft.id)).bodyHtml).toBe('<p>Hi</p>');
  });

  it('stays SENDING until every message is done, then SENT, with reply-to and attachments', async () => {
    const file = await systemClient().fileObject.create({
      data: {
        tenantId: t.tenant.id,
        purpose: 'EMAIL_ATTACHMENT',
        storageKey: `email_attachment/${stamp}/agenda.pdf`,
        filename: 'agenda.pdf',
        contentType: 'application/pdf',
        sizeBytes: 10,
        checksum: 'x',
        isPublic: false,
      },
      select: { id: true },
    });
    const draft = await createCampaign(t.boardCtx, {
      subject: 'Hi {{first_name}}',
      bodyHtml: '<p>Hello</p><a data-type="button" href="{{portal_url}}">Portal</a>',
      audience: { memberIds: [anna, bram] },
      attachmentFileIds: [file.id],
    });
    const sent = await sendCampaign(t.boardCtx, draft.id);
    expect(sent.status).toBe('SENDING');
    expect(sent.recipientCount).toBe(2);

    await runAll(draft.id);
    const after = await getCampaign(t.boardCtx, draft.id);
    expect(after.status).toBe('SENT');
    expect(after.completedAt).not.toBeNull();
    expect(after.stats).toEqual({ SENT: 2 });
    expect(after.attachments.map((a) => a.filename)).toEqual(['agenda.pdf']);

    expect(outbox).toHaveLength(2);
    const mail = outbox[0]!;
    expect(mail.replyTo).toBe(`board@${t.tenant.slug}.test`);
    expect(mail.attachments?.map((a) => a.filename)).toEqual(['agenda.pdf']);
    expect(mail.headers?.['List-Unsubscribe']).toMatch(/^<.*\/api\/email\/unsubscribe\//);
    expect(mail.html).toContain('bgcolor=');
    expect(mail.text).toContain('Portal: http');
  });

  it('skips a member who opted out after queueing, and finishes the campaign', async () => {
    const draft = await createCampaign(t.boardCtx, {
      subject: 'Opt-out',
      bodyHtml: '<p>x</p>',
      audience: { memberIds: [anna, bram] },
      attachmentFileIds: [],
      replyTo: 'secretary@cv1.test',
    });
    await sendCampaign(t.boardCtx, draft.id);
    await updatePreferences(t.memberCtx(bram), bram, { newsletters: false } as never);
    await runAll(draft.id);
    await updatePreferences(t.memberCtx(bram), bram, { newsletters: true } as never);

    const after = await getCampaign(t.boardCtx, draft.id);
    expect(after.status).toBe('SENT');
    expect(after.stats).toEqual({ SENT: 1, SKIPPED: 1 });
    expect(outbox[0]?.replyTo).toBe('secretary@cv1.test');

    const skipped = await listCampaignMessages(t.boardCtx, draft.id, {
      status: 'SKIPPED',
      limit: 25,
    });
    expect(skipped.items).toEqual([
      expect.objectContaining({
        toEmail: email('bram'),
        error: 'no_newsletter_consent',
        memberName: `bram-${stamp} Tester`,
      }),
    ]);
  });

  it('keeps a message queued while retries remain, and fails it on the last attempt', async () => {
    const draft = await createCampaign(t.boardCtx, {
      subject: 'Retry',
      bodyHtml: '<p>x</p>',
      audience: { memberIds: [anna] },
      attachmentFileIds: [],
    });
    await sendCampaign(t.boardCtx, draft.id);
    const [message] = await queued(draft.id);
    failNext = 2;
    await expect(
      processEmail({ emailMessageId: message!.id, tenantId: t.tenant.id }, { finalAttempt: false }),
    ).rejects.toThrow('smtp down');
    expect((await getCampaign(t.boardCtx, draft.id)).status).toBe('SENDING');
    expect(await queued(draft.id)).toHaveLength(1);

    await expect(
      processEmail({ emailMessageId: message!.id, tenantId: t.tenant.id }, { finalAttempt: true }),
    ).rejects.toThrow('smtp down');
    const after = await getCampaign(t.boardCtx, draft.id);
    expect(after.status).toBe('SENT');
    expect(after.stats).toEqual({ FAILED: 1 });
  });

  it('sends a test to yourself without touching the campaign', async () => {
    const draft = await createCampaign(t.boardCtx, {
      subject: 'Draft {{first_name}}',
      bodyHtml: '<p>x</p>',
      audience: { memberIds: [anna] },
      attachmentFileIds: [],
    });
    const result = await sendCampaignTest(t.boardCtx, draft.id, {});
    expect(result.sentTo).toEqual([`board@${t.tenant.slug}.test`]);
    const test = await forTenant(t.tenant.id).emailMessage.findFirstOrThrow({
      where: { template: 'campaign.test', memberId: t.boardMemberId },
      orderBy: { createdAt: 'desc' },
    });
    await processEmail({ emailMessageId: test.id, tenantId: t.tenant.id });
    expect(outbox[0]?.subject).toMatch(/^\[Test\] Draft /);
    expect(outbox[0]?.headers?.['List-Unsubscribe']).toBeUndefined();

    const detail = await getCampaign(t.boardCtx, draft.id);
    expect(detail.status).toBe('DRAFT');
    expect(detail.stats).toEqual({});

    await expect(
      sendCampaignTest(t.boardCtx, draft.id, { emails: ['stranger@elsewhere.test'] }),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    expect(
      (await sendCampaignTest(t.boardCtx, draft.id, { emails: [email('anna')] })).sentTo,
    ).toEqual([email('anna')]);
  });

  it('refuses to schedule or send an empty campaign', async () => {
    const draft = await createCampaign(t.boardCtx, {
      subject: 'Empty',
      bodyHtml: '<p></p>',
      audience: { memberIds: [anna] },
      attachmentFileIds: [],
    });
    await expect(
      scheduleCampaign(t.boardCtx, draft.id, new Date(Date.now() + 3_600_000)),
    ).rejects.toMatchObject({
      code: 'validation_failed',
    });
    await expect(sendCampaign(t.boardCtx, draft.id)).rejects.toMatchObject({
      code: 'validation_failed',
    });
    expect((await getCampaign(t.boardCtx, draft.id)).status).toBe('DRAFT');
  });

  it('unschedules, duplicates and deletes', async () => {
    const draft = await createCampaign(t.boardCtx, {
      subject: 'Later',
      bodyHtml: '<p>x</p>',
      audience: { memberIds: [anna] },
      attachmentFileIds: [],
      scheduledAt: new Date(Date.now() + 3_600_000),
    });
    expect(draft.status).toBe('SCHEDULED');
    const back = await unscheduleCampaign(t.boardCtx, draft.id);
    expect(back.status).toBe('DRAFT');
    expect(back.scheduledAt).toBeNull();

    await updateCampaign(t.boardCtx, draft.id, { subject: 'Later, edited' });
    const copy = await duplicateCampaign(t.boardCtx, draft.id);
    expect(copy.status).toBe('DRAFT');
    expect((await getCampaign(t.boardCtx, copy.id)).subject).toBe('Later, edited');

    await deleteCampaign(t.boardCtx, draft.id);
    await expect(getCampaign(t.boardCtx, draft.id)).rejects.toMatchObject({ code: 'not_found' });

    await sendCampaign(t.boardCtx, copy.id);
    await expect(deleteCampaign(t.boardCtx, copy.id)).rejects.toMatchObject({
      code: 'campaign.already_sent',
    });
  });

  it('the sweep finishes a campaign whose last message completed without callback', async () => {
    const draft = await createCampaign(t.boardCtx, {
      subject: 'Sweep',
      bodyHtml: '<p>x</p>',
      audience: { memberIds: [anna] },
      attachmentFileIds: [],
    });
    await sendCampaign(t.boardCtx, draft.id);
    await forTenant(t.tenant.id).emailMessage.updateMany({
      where: { campaignId: draft.id },
      data: { status: 'SENT' },
    });
    expect((await getCampaign(t.boardCtx, draft.id)).status).toBe('SENDING');
    await sendDueCampaigns();
    expect((await getCampaign(t.boardCtx, draft.id)).status).toBe('SENT');
  });
});
