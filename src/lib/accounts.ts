import {
  AccountType,
  Language,
  PaymentAccount,
  Transaction,
  TransactionEntry,
} from '../types/budget';
import { round2Exact } from './cashFlowForecast';

export const ACCOUNT_ID_DEBIT = 'acc_debit';
export const ACCOUNT_ID_CASH = 'acc_cash';
export const ACCOUNT_ID_CREDIT = 'acc_credit';
export const ACCOUNT_ID_REVOLUT = 'acc_revolut';

export const DEFAULT_CREDIT_LIMIT = 2000;

const ACCOUNTS_STORAGE_PREFIX = 'cf_payment_accounts_v1';

export interface AccountSummaryMetrics {
  debitBalance: number;
  cashBalance: number;
  liquidCash: number;
  creditDebt: number;
  creditLimit: number;
  creditAvailable: number;
  netWorth: number;
}

export function createDefaultAccounts(lang: Language): PaymentAccount[] {
  return [
    {
      id: ACCOUNT_ID_DEBIT,
      name: lang === 'bg' ? 'Дебитна карта' : 'Debit Card',
      type: 'debit',
      balance: 0,
    },
    {
      id: ACCOUNT_ID_CASH,
      name: lang === 'bg' ? 'Кеш в брой' : 'Cash',
      type: 'cash',
      balance: 0,
    },
    {
      id: ACCOUNT_ID_CREDIT,
      name: lang === 'bg' ? 'Кредитна карта' : 'Credit Card',
      type: 'credit',
      balance: 0,
      creditLimit: DEFAULT_CREDIT_LIMIT,
    },
  ];
}

export function getAccountTypeById(accountId?: string): AccountType {
  if (accountId === ACCOUNT_ID_CREDIT) return 'credit';
  if (accountId === ACCOUNT_ID_CASH) return 'cash';
  return 'debit';
}

export function getAccountLabel(accountId: string | undefined, lang: Language): string {
  if (accountId === ACCOUNT_ID_REVOLUT) return 'Revolut';
  const type = getAccountTypeById(accountId);
  if (type === 'credit') return lang === 'bg' ? 'Кредитна карта' : 'Credit Card';
  if (type === 'cash') return lang === 'bg' ? 'Кеш' : 'Cash';
  return lang === 'bg' ? 'Дебитна карта' : 'Debit Card';
}

export function getAccountShortLabel(accountId: string | undefined, lang: Language): string {
  if (accountId === ACCOUNT_ID_REVOLUT) return 'Revolut';
  const type = getAccountTypeById(accountId);
  if (type === 'credit') return lang === 'bg' ? 'Кредитна' : 'Credit';
  if (type === 'cash') return lang === 'bg' ? 'Кеш' : 'Cash';
  return lang === 'bg' ? 'Дебитна' : 'Debit';
}

function getStorageKey(uid?: string | null): string {
  return uid ? `${ACCOUNTS_STORAGE_PREFIX}_${uid}` : ACCOUNTS_STORAGE_PREFIX;
}

function normalizeStoredAccounts(
  rawList: unknown,
  lang: Language
): PaymentAccount[] {
  const defaults = createDefaultAccounts(lang);
  if (!Array.isArray(rawList)) return defaults;

  const byId = new Map<string, Partial<PaymentAccount>>();
  for (const item of rawList) {
    if (item && typeof item === 'object' && 'id' in item) {
      const candidate = item as Partial<PaymentAccount>;
      if (typeof candidate.id === 'string') {
        byId.set(candidate.id, candidate);
      }
    }
  }

  return defaults.map((def) => {
    const saved = byId.get(def.id);
    if (!saved) return def;
    const balance =
      typeof saved.balance === 'number' && Number.isFinite(saved.balance)
        ? round2Exact(saved.balance)
        : def.balance;
    if (def.type === 'credit') {
      const creditLimit =
        typeof saved.creditLimit === 'number' &&
        Number.isFinite(saved.creditLimit) &&
        saved.creditLimit >= 0
          ? round2Exact(saved.creditLimit)
          : def.creditLimit ?? DEFAULT_CREDIT_LIMIT;
      return {
        ...def,
        name: typeof saved.name === 'string' && saved.name.trim() ? saved.name : def.name,
        balance: Math.max(0, balance),
        creditLimit,
      };
    }
    return {
      ...def,
      name: typeof saved.name === 'string' && saved.name.trim() ? saved.name : def.name,
      balance,
    };
  });
}

export function loadBaseAccounts(lang: Language, uid?: string | null): PaymentAccount[] {
  if (typeof window === 'undefined') return createDefaultAccounts(lang);
  const userKey = getStorageKey(uid);
  try {
    const rawUser = window.localStorage.getItem(userKey);
    if (rawUser) {
      return normalizeStoredAccounts(JSON.parse(rawUser), lang);
    }
    if (uid) {
      const legacyRaw = window.localStorage.getItem(ACCOUNTS_STORAGE_PREFIX);
      if (legacyRaw) {
        const migrated = normalizeStoredAccounts(JSON.parse(legacyRaw), lang);
        window.localStorage.setItem(userKey, JSON.stringify(migrated));
        return migrated;
      }
    }
  } catch {
    // Fallback cleanly if storage is corrupted
  }
  return createDefaultAccounts(lang);
}

export function saveBaseAccounts(accounts: readonly PaymentAccount[], uid?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getStorageKey(uid), JSON.stringify(accounts));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Migrates legacy transaction entries lacking `accountId` by assigning Debit Card as default.
 */
export function migrateTransactionAccount<
  T extends Partial<Pick<TransactionEntry, 'accountId' | 'isTransfer' | 'toAccountId'>>
>(tx: T): T & { accountId: string } {
  const accountId =
    typeof tx.accountId === 'string' && tx.accountId.trim().length > 0
      ? tx.accountId
      : ACCOUNT_ID_DEBIT;
  return {
    ...tx,
    accountId,
    ...(tx.isTransfer ? { isTransfer: true } : {}),
    ...(tx.toAccountId ? { toAccountId: tx.toAccountId } : {}),
  };
}

export function applyTransactionToAccounts(
  accounts: readonly PaymentAccount[],
  tx: Pick<
    Transaction,
    'group' | 'amount' | 'status' | 'accountId' | 'isTransfer' | 'toAccountId'
  >
): PaymentAccount[] {
  const next = accounts.map((acc) => ({ ...acc }));
  const status = tx.status ?? 'cleared';
  if (status !== 'cleared') return next;

  const amount = round2Exact(Math.max(0, tx.amount));
  if (amount <= 0) return next;

  const sourceId = tx.accountId || ACCOUNT_ID_DEBIT;
  const sourceAcc = next.find((a) => a.id === sourceId) ?? next[0];
  if (!sourceAcc) return next;

  if (tx.isTransfer && tx.toAccountId) {
    if (tx.toAccountId === sourceAcc.id) return next;
    const destAcc = next.find((a) => a.id === tx.toAccountId);

    if (sourceAcc.type === 'credit') {
      sourceAcc.balance = round2Exact(sourceAcc.balance + amount);
    } else {
      sourceAcc.balance = round2Exact(sourceAcc.balance - amount);
    }

    if (destAcc) {
      if (destAcc.type === 'credit') {
        destAcc.balance = round2Exact(Math.max(0, destAcc.balance - amount));
      } else {
        destAcc.balance = round2Exact(destAcc.balance + amount);
      }
    }
    return next;
  }

  if (tx.group === 'income') {
    if (sourceAcc.type === 'credit') {
      sourceAcc.balance = round2Exact(Math.max(0, sourceAcc.balance - amount));
    } else {
      sourceAcc.balance = round2Exact(sourceAcc.balance + amount);
    }
    return next;
  }

  // Expense, bill, or savings outflow
  if (sourceAcc.type === 'credit') {
    sourceAcc.balance = round2Exact(sourceAcc.balance + amount);
  } else {
    sourceAcc.balance = round2Exact(sourceAcc.balance - amount);
  }
  return next;
}

export function recalculateAccountBalances(
  baseAccounts: readonly PaymentAccount[],
  transactions: readonly Transaction[]
): PaymentAccount[] {
  let current = baseAccounts.map((acc) => ({ ...acc }));
  for (const rawTx of transactions) {
    const tx = migrateTransactionAccount(rawTx);
    current = applyTransactionToAccounts(current, tx);
  }
  return current;
}

export function computeAccountSummary(
  accounts: readonly PaymentAccount[]
): AccountSummaryMetrics {
  let debitBalance = 0;
  let cashBalance = 0;
  let creditDebt = 0;
  let creditLimit = 0;

  for (const acc of accounts) {
    if (acc.type === 'debit') {
      debitBalance = round2Exact(debitBalance + acc.balance);
    } else if (acc.type === 'cash') {
      cashBalance = round2Exact(cashBalance + acc.balance);
    } else if (acc.type === 'credit') {
      creditDebt = round2Exact(creditDebt + Math.max(0, acc.balance));
      creditLimit = round2Exact(creditLimit + Math.max(0, acc.creditLimit ?? 0));
    }
  }

  const liquidCash = round2Exact(debitBalance + cashBalance);
  const creditAvailable = round2Exact(Math.max(0, creditLimit - creditDebt));
  const netWorth = round2Exact(liquidCash - creditDebt);

  return {
    debitBalance,
    cashBalance,
    liquidCash,
    creditDebt,
    creditLimit,
    creditAvailable,
    netWorth,
  };
}
