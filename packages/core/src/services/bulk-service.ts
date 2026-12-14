import {
  BULK_MAX_MEMBERS,
  bulkEmailActionSchema,
  bulkInvoiceActionSchema,
  PERMISSIONS,
  type BulkAction,
  type BulkRequest,
  type BulkResult,
  type MemberFilter,
  type MemberSelection,
  type Permission,
} from '@memberadmin/contracts';
import { forTenant, withTenantTransaction } from '@memberadmin/database';
import { assertPermission } from '../authz';
import type { ServiceContext } from '../context';
import { NotFoundError, ValidationError } from '../errors';
import { recordAudit } from './audit-service';
import { displayName } from './auth-service';
import { sendBulkEmail } from './campaign-service';
import { createMembersSelectionExport } from './export-service';
import { createInvoiceInTx } from './invoice-service';
import { compileMemberWhere } from './member-filter';
import {
  ALLOWED_TRANSITIONS as ALLOWED,
  addMemberToGroup,
  applyStatusChange,
  endMemberGroupMembership,
  trashMemberInTx,
} from './member-service';
import { loadSavedFilterDefinition } from './saved-filter-service';

const SKIPPED_LIST_LIMIT = 200;

/** Permission each action needs on top of `members:read`. */
const ACTION_PERMISSION: Record<BulkAction['kind'], Permission> = {
  change_status: PERMISSIONS.MEMBERS_WRITE,
  add_to_group: PERMISSIONS.GROUPS_WRITE,
  remove_from_group: PERMISSIONS.GROUPS_WRITE,
  export: PERMISSIONS.MEMBERS_EXPORT,
  trash: PERMISSIONS.MEMBERS_DELETE,
  email: PERMISSIONS.COMMUNICATIONS_SEND,
  invoice: PERMISSIONS.PAYMENTS_MANAGE,
};

export interface ResolvedSelection {
  /** Concrete filter, when the selection was given as a filter or saved filter. */
  filter: MemberFilter | null;
  where: Awaited<ReturnType<typeof compileMemberWhere>>;
  requestedIds: string[] | null;
}

/** Turns `{ ids } | { filter } | { savedFilterId }` (+ `asOf`) into a Prisma where. */
export async function resolveSelection(
  ctx: ServiceContext,
  selection: Pick<MemberSelection, 'ids' | 'filter' | 'savedFilterId' | 'asOf'>,
  options: { trashed?: boolean } = {},
): Promise<ResolvedSelection> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const filter =
    selection.filter ??
    (selection.savedFilterId
      ? await loadSavedFilterDefinition(ctx, selection.savedFilterId)
      : null);
  const base = options.trashed
    ? { deletedAt: { not: null }, anonymizedAt: null }
    : { deletedAt: null };
  const where = await compileMemberWhere(ctx.tenant.id, {
    base,
    filters: [filter],
    asOf: selection.asOf,
  });
  return {
    filter,
    requestedIds: selection.ids ?? null,
    where: selection.ids ? { AND: [{ id: { in: selection.ids } }, where] } : where,
  };
}

/**
 * `POST /members/bulk`. Everything but `export` runs inline in one transaction,
 * capped at BULK_MAX_MEMBERS so a request stays well inside its timeout; larger
 * selections should be split by filter.
 */
export async function runBulkAction(
  ctx: ServiceContext,
  request: BulkRequest,
): Promise<BulkResult> {
  const { action } = request;
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  assertPermission(ctx, ACTION_PERMISSION[action.kind]);
  const invoiceAction = action.kind === 'invoice' ? parseInvoiceAction(action) : undefined;

  const selection = await resolveSelection(ctx, request);
  const db = forTenant(ctx.tenant.id);

  if (action.kind === 'export') {
    const matched = await db.member.count({ where: selection.where });
    let job: { id: string } | undefined;
    if (!request.dryRun && matched > 0) {
      job = await createMembersSelectionExport(ctx, {
        ...(selection.requestedIds ? { memberIds: selection.requestedIds } : {}),
        filter: selection.filter,
        ...(request.asOf ? { asOf: request.asOf } : {}),
      });
    }
    // The ids form is exact; with a filter the worker re-evaluates it when it runs.
    return {
      action: 'export',
      dryRun: request.dryRun,
      matched,
      affected: matched,
      skippedCount: 0,
      skipped: [],
      ...(job ? { exportJobId: job.id } : {}),
    };
  }

  if (action.kind === 'email') {
    const parsed = bulkEmailActionSchema.safeParse(action);
    if (!parsed.success) {
      throw new ValidationError(
        'The email action needs a subject and a bodyHtml',
        parsed.error.issues.map((issue) => ({
          path: `action.${issue.path.join('.')}`,
          message: issue.message,
        })),
      );
    }
    const found = await db.member.findMany({
      where: selection.where,
      select: { id: true },
      orderBy: { id: 'asc' },
      take: BULK_MAX_MEMBERS + 1,
    });
    if (found.length > BULK_MAX_MEMBERS) {
      throw new ValidationError(
        `A bulk action handles at most ${BULK_MAX_MEMBERS} members; narrow the selection`,
        [{ path: 'filter', message: 'selection_too_large' }],
      );
    }
    const sent = found.length
      ? await sendBulkEmail(ctx, {
          memberIds: found.map((m) => m.id),
          ...parsed.data,
          dryRun: request.dryRun,
        })
      : { recipients: 0, excluded: { noNewsletterConsent: 0, suppressed: 0 } };
    const skippedCount = sent.excluded.noNewsletterConsent + sent.excluded.suppressed;
    return {
      action: 'email',
      dryRun: request.dryRun,
      matched: found.length,
      affected: sent.recipients,
      skippedCount,
      skipped: [
        ...(sent.excluded.noNewsletterConsent
          ? [
              {
                memberId: '*',
                reason: 'no_newsletter_consent',
                detail: String(sent.excluded.noNewsletterConsent),
              },
            ]
          : []),
        ...(sent.excluded.suppressed
          ? [{ memberId: '*', reason: 'suppressed', detail: String(sent.excluded.suppressed) }]
          : []),
      ],
      ...('campaignId' in sent && sent.campaignId ? { campaignId: sent.campaignId } : {}),
    };
  }

  const members = await db.member.findMany({
    where: selection.where,
    select: {
      id: true,
      status: true,
      leftAt: true,
      joinedAt: true,
      firstName: true,
      namePrefix: true,
      preferredName: true,
      lastName: true,
    },
    orderBy: { id: 'asc' },
    take: BULK_MAX_MEMBERS + 1,
  });
  if (members.length > BULK_MAX_MEMBERS) {
    throw new ValidationError(
      `A bulk action handles at most ${BULK_MAX_MEMBERS} members; narrow the selection`,
      [{ path: 'filter', message: 'selection_too_large' }],
    );
  }

  const skipped: BulkResult['skipped'] = [];
  const names = new Map(members.map((m) => [m.id, displayName(m)]));
  const skip = (memberId: string, reason: string, detail?: string) => {
    const name = names.get(memberId);
    skipped.push({
      memberId,
      reason,
      ...(detail ? { detail } : {}),
      ...(name ? { displayName: name } : {}),
    });
  };
  let affected = 0;

  // ids that no longer exist or are trashed
  if (selection.requestedIds) {
    const found = new Set(members.map((m) => m.id));
    for (const id of selection.requestedIds) if (!found.has(id)) skip(id, 'not_found');
  }

  if (action.kind === 'add_to_group' || action.kind === 'remove_from_group') {
    const group = await db.memberGroup.findFirst({
      where: { id: action.groupId },
      select: { id: true },
    });
    if (!group) throw new NotFoundError('Group');
  }

  await withTenantTransaction(
    ctx.tenant.id,
    async (uow) => {
      for (const member of members) {
        switch (action.kind) {
          case 'change_status': {
            if (member.status === action.status) {
              skip(member.id, 'unchanged');
              break;
            }
            if (!canTransition(member.status, action.status)) {
              skip(member.id, 'invalid_transition', `${member.status} -> ${action.status}`);
              break;
            }
            if (!request.dryRun) {
              await applyStatusChange(uow, ctx, member, action.status, {
                reason: action.reason ?? 'Bulk status change',
                effectiveAt: action.effectiveAt,
              });
            }
            affected++;
            break;
          }
          case 'add_to_group': {
            if (request.dryRun) {
              affected++;
              break;
            }
            const outcome = await addMemberToGroup(uow, ctx, member.id, action.groupId);
            if (outcome === 'added') affected++;
            else skip(member.id, 'already_member');
            break;
          }
          case 'remove_from_group': {
            if (request.dryRun) {
              affected++;
              break;
            }
            const outcome = await endMemberGroupMembership(
              uow,
              ctx.tenant.id,
              member.id,
              action.groupId,
            );
            if (outcome === 'removed') affected++;
            else skip(member.id, 'not_member');
            break;
          }
          case 'invoice': {
            if (!request.dryRun) {
              await createInvoiceInTx(uow, ctx, {
                memberId: member.id,
                lines: [
                  {
                    description: invoiceAction!.description,
                    unitCents: invoiceAction!.amountCents,
                  },
                ],
                dueAt: invoiceAction!.dueAt,
                sendEmail: invoiceAction!.sendEmail,
              });
            }
            affected++;
            break;
          }
          case 'trash': {
            if (!request.dryRun) await trashMemberInTx(uow, ctx, member.id, action.reason);
            affected++;
            break;
          }
        }
      }

      if (!request.dryRun) {
        await recordAudit(uow, ctx, {
          action: 'member.bulk_action',
          entityType: 'Member',
          after: {
            kind: action.kind,
            ...(action.kind === 'change_status' ? { status: action.status } : {}),
            ...('groupId' in action ? { groupId: action.groupId } : {}),
            ...(invoiceAction
              ? { amountCents: invoiceAction.amountCents, description: invoiceAction.description }
              : {}),
            matched: members.length,
            affected,
            skipped: skipped.length,
            memberIds: members.slice(0, 200).map((m) => m.id),
          },
        });
      }
    },
    { timeoutMs: 120_000 },
  );

  return {
    action: action.kind,
    dryRun: request.dryRun,
    matched: members.length,
    affected,
    skippedCount: skipped.length,
    skipped: skipped.slice(0, SKIPPED_LIST_LIMIT),
  };
}

function canTransition(from: string, to: string): boolean {
  return ALLOWED[from]?.includes(to) ?? false;
}

function parseInvoiceAction(action: BulkAction) {
  const parsed = bulkInvoiceActionSchema.safeParse(action);
  if (!parsed.success) {
    throw new ValidationError(
      'The invoice action needs a description and an amountCents (and optional dueAt, sendEmail)',
      parsed.error.issues.map((issue) => ({
        path: `action.${issue.path.join('.')}`,
        message: issue.message,
      })),
    );
  }
  return parsed.data;
}
