import {
  EXPENSE_CLAIM_TRANSITIONS,
  expenseClaimActionAllowed,
  expenseClaimStatusSchema,
  type ExpenseClaimAction,
  type ExpenseClaimStatus,
} from '@memberadmin/contracts';
import { describe, expect, it } from 'vitest';
import { formatExpenseClaimNumber } from '../src/services/expense-service';

const STATUSES = expenseClaimStatusSchema.options;
const allowed = (action: ExpenseClaimAction) =>
  STATUSES.filter((status) => expenseClaimActionAllowed(status, action));

describe('expense claim status transitions', () => {
  it('matches the status model in docs/expense-claims.md', () => {
    expect(allowed('update')).toEqual(['SUBMITTED', 'RETURNED']);
    expect(allowed('withdraw')).toEqual(['SUBMITTED', 'RETURNED']);
    expect(allowed('resubmit')).toEqual(['RETURNED']);
    expect(allowed('approve')).toEqual(['SUBMITTED']);
    expect(allowed('reject')).toEqual(['SUBMITTED']);
    expect(allowed('return')).toEqual(['SUBMITTED']);
    expect(allowed('markPaid')).toEqual(['APPROVED']);
  });

  it('treats REJECTED, WITHDRAWN and PAID as final, and PAYING as owned by payout batches', () => {
    const actions = Object.keys(EXPENSE_CLAIM_TRANSITIONS) as ExpenseClaimAction[];
    for (const status of ['REJECTED', 'WITHDRAWN', 'PAID', 'PAYING'] as ExpenseClaimStatus[]) {
      expect(actions.filter((action) => expenseClaimActionAllowed(status, action))).toEqual([]);
    }
  });

  it('never edits once approved', () => {
    for (const status of ['APPROVED', 'PAYING', 'PAID'] as ExpenseClaimStatus[]) {
      expect(expenseClaimActionAllowed(status, 'update')).toBe(false);
    }
  });

  it('formats claim numbers as D<year>-<0000>', () => {
    expect(formatExpenseClaimNumber(2026, 12)).toBe('D2026-0012');
    expect(formatExpenseClaimNumber(2027, 12345)).toBe('D2027-12345');
  });
});
