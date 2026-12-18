import { BudgetGroup, Language, TransactionEntry } from '../types/budget';
import {
  ACCOUNT_ID_CASH,
  ACCOUNT_ID_CREDIT,
  ACCOUNT_ID_DEBIT,
  ACCOUNT_ID_REVOLUT,
} from './accounts';
import { round2 } from './calculations';
import { deriveMoneyBucket } from './cashFlowForecast';
import { findSubcategoryById } from '../data/categories';

export type JsonTxType = 'expense' | 'income' | 'transfer';

export interface RawJsonTransaction {
  date: string;
  time: string;
  type: JsonTxType;
  amount: number;
  currency: string;
  account: string;
  toAccount?: string;
  category: string;
  merchant: string;
}

export interface DedupeCandidate {
  id?: string;
  date: string;
  time?: string;
  amount: number;
  note: string;
}

export type DuplicateMatchType =
  | 'exact_id'
  | 'exact_timed'
  | 'same_day_amount_merchant'
  | 'fuzzy_merchant';

export interface DuplicateMatchInfo {
  reason: 'already_saved' | 'within_batch';
  matchType: DuplicateMatchType;
  matchedLabel: string;
}

export interface ExistingTransactionLookup {
  ids: Set<string>;
  keys: Set<string>;
  fallbackKeys: Set<string>;
  records: DedupeCandidate[];
}

export interface ParsedJsonTransaction {
  deterministicId: string;
  dedupeKey: string;
  monthKey: string; // YYYY-MM
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  type: JsonTxType;
  group: BudgetGroup;
  amount: number; // positive rounded 2dp
  signedAmount: number; // raw signed amount for preview
  currency: string;
  accountId: string;
  rawAccount: string;
  isTransfer: boolean;
  toAccountId?: string;
  rawToAccount?: string;
  rawCategory: string;
  categoryId: string;
  subcategoryId: string;
  subcategoryNameEn: string;
  subcategoryNameBg: string;
  merchant: string;
  bucket: 'living' | 'bills' | 'savings';
  duplicateReason: 'none' | 'within_batch' | 'already_saved';
  duplicateMatchType?: DuplicateMatchType;
  duplicateOf?: string;
  currencyWarning?: string;
}

export interface JsonValidationError {
  index: number; // 1-based row number
  message: string;
}

export interface JsonParseResult {
  items: ParsedJsonTransaction[];
  errors: JsonValidationError[];
  syntaxError?: string;
  totalRows: number;
  withinBatchDuplicates: number;
  alreadySavedDuplicates: number;
  monthCounts: Record<string, number>;
}

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_REGEX = /^\d{2}:\d{2}$/;

const JSON_CATEGORY_MAP: Record<
  string,
  { categoryId: string; subcategoryId: string; group: BudgetGroup }
> = {
  food: { categoryId: 'cat_food_drinks', subcategoryId: 'sub_rest_fastfood', group: 'variable' },
  coffee_snacks: { categoryId: 'cat_food_drinks', subcategoryId: 'sub_bar_cafe', group: 'variable' },
  groceries: { categoryId: 'cat_food_drinks', subcategoryId: 'sub_groceries', group: 'variable' },
  shopping: { categoryId: 'cat_shopping', subcategoryId: 'sub_leisure_time', group: 'variable' },
  home_hardware: { categoryId: 'cat_shopping', subcategoryId: 'sub_home_garden', group: 'variable' },
  electronics: {
    categoryId: 'cat_shopping',
    subcategoryId: 'sub_electronics_accessories',
    group: 'variable',
  },
  pharmacy: {
    categoryId: 'cat_shopping',
    subcategoryId: 'sub_drugstore_chemist',
    group: 'variable',
  },
  health_care: {
    categoryId: 'cat_shopping',
    subcategoryId: 'sub_health_beauty',
    group: 'variable',
  },
  personal_care: {
    categoryId: 'cat_life_entertainment',
    subcategoryId: 'sub_wellness_beauty',
    group: 'variable',
  },
  utilities: { categoryId: 'cat_housing', subcategoryId: 'sub_energy_utilities', group: 'bills' },
  insurance: {
    categoryId: 'cat_financial_expenses',
    subcategoryId: 'sub_insurances',
    group: 'bills',
  },
  fees: {
    categoryId: 'cat_financial_expenses',
    subcategoryId: 'sub_charges_fees',
    group: 'bills',
  },
  loan_interest: {
    categoryId: 'cat_financial_expenses',
    subcategoryId: 'sub_loans_interests',
    group: 'bills',
  },
  loan_principal: { categoryId: 'cat_housing', subcategoryId: 'sub_mortgage', group: 'bills' },
  loan_extra: { categoryId: 'cat_housing', subcategoryId: 'sub_mortgage', group: 'bills' },
  transport_fuel: { categoryId: 'cat_vehicle', subcategoryId: 'sub_fuel', group: 'variable' },
  transport_tolls: { categoryId: 'cat_vehicle', subcategoryId: 'sub_parking', group: 'variable' },
  parking: { categoryId: 'cat_vehicle', subcategoryId: 'sub_parking', group: 'variable' },
  delivery_courier: {
    categoryId: 'cat_communication_pc',
    subcategoryId: 'sub_postal_services',
    group: 'variable',
  },
  donations: {
    categoryId: 'cat_life_entertainment',
    subcategoryId: 'sub_charity_gifts',
    group: 'variable',
  },
  salary: { categoryId: 'cat_income', subcategoryId: 'sub_inc_wage_invoices', group: 'income' },
  transfer_in: { categoryId: 'cat_income', subcategoryId: 'sub_inc_refunds', group: 'income' },
  transfer_out: { categoryId: 'cat_others', subcategoryId: 'sub_missing', group: 'variable' },
};

export function mapJsonAccountToId(raw?: string): string {
  const normalized = (raw || '').trim().toLowerCase();
  if (normalized === 'credit' || normalized === 'credit_card' || normalized === 'acc_credit') {
    return ACCOUNT_ID_CREDIT;
  }
  if (normalized === 'cash' || normalized === 'acc_cash') {
    return ACCOUNT_ID_CASH;
  }
  if (normalized === 'revolut' || normalized === 'acc_revolut') {
    return ACCOUNT_ID_REVOLUT;
  }
  return ACCOUNT_ID_DEBIT;
}

export function resolveJsonCategoryMapping(
  rawCategory: string,
  txType: JsonTxType
): {
  categoryId: string;
  subcategoryId: string;
  group: BudgetGroup;
  subcategoryNameEn: string;
  subcategoryNameBg: string;
} {
  const key = rawCategory.trim().toLowerCase();
  if (txType === 'transfer') {
    return {
      categoryId: 'cat_others',
      subcategoryId: 'sub_missing',
      group: 'variable',
      subcategoryNameEn: 'Internal Transfer',
      subcategoryNameBg: 'Вътрешен трансфер',
    };
  }

  const mapped = JSON_CATEGORY_MAP[key];
  if (mapped) {
    const found = findSubcategoryById(mapped.subcategoryId);
    const group: BudgetGroup = txType === 'income' ? 'income' : mapped.group === 'income' ? 'variable' : mapped.group;
    return {
      categoryId: mapped.categoryId,
      subcategoryId: mapped.subcategoryId,
      group,
      subcategoryNameEn: found?.subcategory.name || rawCategory,
      subcategoryNameBg: found?.subcategory.nameBg || rawCategory,
    };
  }

  if (txType === 'income') {
    const found = findSubcategoryById('sub_inc_wage_invoices');
    return {
      categoryId: 'cat_income',
      subcategoryId: 'sub_inc_wage_invoices',
      group: 'income',
      subcategoryNameEn: found?.subcategory.name || 'Income',
      subcategoryNameBg: found?.subcategory.nameBg || 'Приход',
    };
  }

  const fallback = findSubcategoryById('sub_missing');
  return {
    categoryId: 'cat_others',
    subcategoryId: 'sub_missing',
    group: 'variable',
    subcategoryNameEn: fallback?.subcategory.name || 'Others',
    subcategoryNameBg: fallback?.subcategory.nameBg || 'Други',
  };
}

/**
 * Normalizes a merchant / note string for reliable duplicate matching across sources.
 */
export function normalizeMerchant(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[*\-_.,'"/\\()[\]{}:;!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Checks if two merchant names refer to the same merchant:
 * - 'exact' if normalized names are identical
 * - 'fuzzy' if one contains the other (min length >= 5, or prefix word boundary >= 4)
 * - 'none' otherwise
 */
export function areMerchantsEquivalent(a: string, b: string): 'exact' | 'fuzzy' | 'none' {
  const na = normalizeMerchant(a);
  const nb = normalizeMerchant(b);
  if (!na || !nb) return 'none';
  if (na === nb) return 'exact';
  const [shorter, longer] = na.length <= nb.length ? [na, nb] : [nb, na];
  if (shorter.length >= 5 && longer.includes(shorter)) return 'fuzzy';
  if (shorter.length >= 4 && longer.startsWith(`${shorter} `)) return 'fuzzy';
  return 'none';
}

export function formatDuplicateMatchLabel(record: DedupeCandidate): string {
  const amt = round2(Math.abs(record.amount)).toFixed(2);
  const timePart = record.time?.trim() ? ` ${record.time.trim()}` : '';
  const notePart = (record.note || '').trim();
  return `${record.date.trim()}${timePart} · ${notePart} · €${amt}`;
}

function matchSingleDuplicate(
  candidate: DedupeCandidate,
  target: DedupeCandidate
): Omit<DuplicateMatchInfo, 'reason'> | null {
  if (candidate.id && target.id && candidate.id === target.id) {
    return {
      matchType: 'exact_id',
      matchedLabel: formatDuplicateMatchLabel(target),
    };
  }

  const cDate = candidate.date.trim();
  const tDate = target.date.trim();
  if (!cDate || cDate !== tDate) return null;

  const cAmt = round2(Math.abs(candidate.amount));
  const tAmt = round2(Math.abs(target.amount));
  if (Math.abs(cAmt - tAmt) >= 0.005) return null;

  // If BOTH records have explicit times and they differ, treat as distinct transactions
  // (e.g., two separate coffees at 09:00 and 14:00 for €0.80).
  const cTime = (candidate.time || '').trim();
  const tTime = (target.time || '').trim();
  if (cTime && tTime && cTime !== tTime) return null;

  const eq = areMerchantsEquivalent(candidate.note, target.note);
  if (eq === 'none') return null;

  if (eq === 'exact' && cTime && tTime && cTime === tTime) {
    return {
      matchType: 'exact_timed',
      matchedLabel: formatDuplicateMatchLabel(target),
    };
  }
  if (eq === 'exact') {
    return {
      matchType: 'same_day_amount_merchant',
      matchedLabel: formatDuplicateMatchLabel(target),
    };
  }
  return {
    matchType: 'fuzzy_merchant',
    matchedLabel: formatDuplicateMatchLabel(target),
  };
}

/**
 * Checks whether `candidate` duplicates any existing saved record or earlier batch record.
 */
export function findDuplicateMatch(
  candidate: DedupeCandidate,
  existingRecords: ReadonlyArray<DedupeCandidate>,
  batchRecords?: ReadonlyArray<DedupeCandidate>
): DuplicateMatchInfo | null {
  for (const existing of existingRecords) {
    const match = matchSingleDuplicate(candidate, existing);
    if (match) {
      return { reason: 'already_saved', ...match };
    }
  }
  if (batchRecords) {
    for (const prev of batchRecords) {
      const match = matchSingleDuplicate(candidate, prev);
      if (match) {
        return { reason: 'within_batch', ...match };
      }
    }
  }
  return null;
}

/**
 * Generates a canonical deduplication key based on date + time + absolute amount + merchant.
 */
export function makeTransactionDedupeKey(
  date: string,
  time: string | undefined,
  amount: number,
  merchant: string
): string {
  const cleanDate = date.trim();
  const cleanTime = (time || '').trim();
  const cleanAmt = round2(Math.abs(amount)).toFixed(2);
  const cleanMerchant = normalizeMerchant(merchant);
  return `${cleanDate}|${cleanTime}|${cleanAmt}|${cleanMerchant}`;
}

/**
 * Dual 32-bit FNV-1a hash returning a stable 16-char hex ID matching Firestore ID rules.
 */
export function generateDeterministicTxId(
  date: string,
  time: string,
  amount: number,
  merchant: string
): string {
  const key = makeTransactionDedupeKey(date, time, amount, merchant);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < key.length; i += 1) {
    const ch = key.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i << 1);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `jtx_${hex1}${hex2}`;
}

export function buildExistingTransactionLookup(
  transactions: ReadonlyArray<
    Pick<TransactionEntry, 'id' | 'date' | 'time' | 'amount' | 'note'>
  >
): ExistingTransactionLookup {
  const ids = new Set<string>();
  const keys = new Set<string>();
  const fallbackKeys = new Set<string>();
  const records: DedupeCandidate[] = [];
  for (const tx of transactions) {
    if (tx.id) ids.add(tx.id);
    const note = tx.note || '';
    if (tx.time) {
      keys.add(makeTransactionDedupeKey(tx.date, tx.time, tx.amount, note));
    } else {
      fallbackKeys.add(makeTransactionDedupeKey(tx.date, '', tx.amount, note));
    }
    records.push({
      id: tx.id,
      date: tx.date,
      ...(tx.time ? { time: tx.time } : {}),
      amount: tx.amount,
      note,
    });
  }
  return { ids, keys, fallbackKeys, records };
}

function isValidCalendarDate(iso: string): boolean {
  if (!DATE_REGEX.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function isValidTime(time: string): boolean {
  if (!TIME_REGEX.test(time)) return false;
  const [hh, mm] = time.split(':').map(Number);
  return hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59;
}

export function parseAndValidateJsonTransactions(
  rawText: string,
  lang: Language,
  existingLookup: ExistingTransactionLookup
): JsonParseResult {
  const isBg = lang === 'bg';
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      items: [],
      errors: [],
      totalRows: 0,
      withinBatchDuplicates: 0,
      alreadySavedDuplicates: 0,
      monthCounts: {},
    };
  }

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(trimmed);
  } catch (err) {
    return {
      items: [],
      errors: [],
      syntaxError:
        isBg
          ? `Невалиден JSON синтаксис: ${err instanceof Error ? err.message : String(err)}`
          : `Invalid JSON syntax: ${err instanceof Error ? err.message : String(err)}`,
      totalRows: 0,
      withinBatchDuplicates: 0,
      alreadySavedDuplicates: 0,
      monthCounts: {},
    };
  }

  if (!Array.isArray(parsedUnknown)) {
    return {
      items: [],
      errors: [],
      syntaxError: isBg
        ? 'Очаква се JSON масив [...] от транзакции.'
        : 'Expected a JSON array [...] of transactions.',
      totalRows: 0,
      withinBatchDuplicates: 0,
      alreadySavedDuplicates: 0,
      monthCounts: {},
    };
  }

  const items: ParsedJsonTransaction[] = [];
  const errors: JsonValidationError[] = [];
  const seenBatchRecords: DedupeCandidate[] = [];
  const monthCounts: Record<string, number> = {};
  let withinBatchDuplicates = 0;
  let alreadySavedDuplicates = 0;

  parsedUnknown.forEach((rawItem: unknown, idx: number) => {
    const rowNum = idx + 1;
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      errors.push({
        index: rowNum,
        message: isBg ? 'Записът не е валиден обект.' : 'Entry must be a JSON object.',
      });
      return;
    }

    const obj = rawItem as Record<string, unknown>;
    const date = typeof obj.date === 'string' ? obj.date.trim() : '';
    const time = typeof obj.time === 'string' ? obj.time.trim() : '';
    const typeRaw = typeof obj.type === 'string' ? obj.type.trim().toLowerCase() : '';
    const amountRaw = typeof obj.amount === 'number' ? obj.amount : Number(obj.amount);
    const currency =
      typeof obj.currency === 'string' && obj.currency.trim()
        ? obj.currency.trim().toUpperCase()
        : 'EUR';
    const accountRaw = typeof obj.account === 'string' ? obj.account.trim() : 'debit';
    const toAccountRaw =
      typeof obj.toAccount === 'string' && obj.toAccount.trim()
        ? obj.toAccount.trim()
        : undefined;
    const categoryRaw = typeof obj.category === 'string' ? obj.category.trim() : '';
    const merchant = typeof obj.merchant === 'string' ? obj.merchant.trim() : '';

    if (!isValidCalendarDate(date)) {
      errors.push({
        index: rowNum,
        message: isBg
          ? `Невалидна дата "${date}" (очаква се YYYY-MM-DD).`
          : `Invalid date "${date}" (expected YYYY-MM-DD).`,
      });
      return;
    }

    if (time && !isValidTime(time)) {
      errors.push({
        index: rowNum,
        message: isBg
          ? `Невалиден час "${time}" (очаква се HH:MM).`
          : `Invalid time "${time}" (expected HH:MM).`,
      });
      return;
    }

    if (typeRaw !== 'expense' && typeRaw !== 'income' && typeRaw !== 'transfer') {
      errors.push({
        index: rowNum,
        message: isBg
          ? `Невалиден тип "${typeRaw}" (допустими: expense, income, transfer).`
          : `Invalid type "${typeRaw}" (allowed: expense, income, transfer).`,
      });
      return;
    }

    if (!Number.isFinite(amountRaw) || amountRaw === 0) {
      errors.push({
        index: rowNum,
        message: isBg ? 'Сумата трябва да е число различно от 0.' : 'Amount must be a non-zero number.',
      });
      return;
    }

    if (!merchant) {
      errors.push({
        index: rowNum,
        message: isBg ? 'Липсва полето merchant (търговец/описание).' : 'Missing merchant field.',
      });
      return;
    }

    const txType: JsonTxType = typeRaw;
    const absAmount = round2(Math.abs(amountRaw));
    if (absAmount <= 0 || absAmount > 10_000_000) {
      errors.push({
        index: rowNum,
        message: isBg ? 'Сумата е извън допустимия диапазон.' : 'Amount is out of allowed range.',
      });
      return;
    }

    const monthKey = date.slice(0, 7);
    const dedupeKey = makeTransactionDedupeKey(date, time, absAmount, merchant);
    const deterministicId = generateDeterministicTxId(date, time, absAmount, merchant);
    const candidate: DedupeCandidate = {
      id: deterministicId,
      date,
      ...(time ? { time } : {}),
      amount: absAmount,
      note: merchant,
    };

    let duplicateReason: ParsedJsonTransaction['duplicateReason'] = 'none';
    let duplicateMatchType: DuplicateMatchType | undefined;
    let duplicateOf: string | undefined;

    const dupMatch = findDuplicateMatch(candidate, existingLookup.records, seenBatchRecords);
    if (dupMatch) {
      duplicateReason = dupMatch.reason;
      duplicateMatchType = dupMatch.matchType;
      duplicateOf = dupMatch.matchedLabel;
      if (dupMatch.reason === 'already_saved') {
        alreadySavedDuplicates += 1;
      } else {
        withinBatchDuplicates += 1;
      }
    } else if (existingLookup.ids.has(deterministicId) || existingLookup.keys.has(dedupeKey)) {
      duplicateReason = 'already_saved';
      duplicateMatchType = existingLookup.ids.has(deterministicId) ? 'exact_id' : 'exact_timed';
      duplicateOf = formatDuplicateMatchLabel(candidate);
      alreadySavedDuplicates += 1;
    } else {
      seenBatchRecords.push(candidate);
    }

    const accountId = mapJsonAccountToId(accountRaw);
    const isTransfer = txType === 'transfer';
    const toAccountId = isTransfer
      ? mapJsonAccountToId(toAccountRaw || 'revolut')
      : undefined;
    const catMapping = resolveJsonCategoryMapping(categoryRaw, txType);

    if (duplicateReason === 'none') {
      monthCounts[monthKey] = (monthCounts[monthKey] || 0) + 1;
    }

    items.push({
      deterministicId,
      dedupeKey,
      monthKey,
      date,
      time,
      type: txType,
      group: catMapping.group,
      amount: absAmount,
      signedAmount: round2(amountRaw),
      currency,
      accountId,
      rawAccount: accountRaw,
      isTransfer,
      toAccountId,
      rawToAccount: toAccountRaw,
      rawCategory: categoryRaw || 'other',
      categoryId: catMapping.categoryId,
      subcategoryId: catMapping.subcategoryId,
      subcategoryNameEn: isTransfer
        ? toAccountId === ACCOUNT_ID_REVOLUT
          ? 'Transfer to Revolut'
          : toAccountId === ACCOUNT_ID_CREDIT
          ? 'Credit Card Repayment'
          : 'Internal Transfer'
        : catMapping.subcategoryNameEn,
      subcategoryNameBg: isTransfer
        ? toAccountId === ACCOUNT_ID_REVOLUT
          ? 'Трансфер към Revolut'
          : toAccountId === ACCOUNT_ID_CREDIT
          ? 'Погасяване на кредитна карта'
          : 'Вътрешен трансфер'
        : catMapping.subcategoryNameBg,
      merchant: merchant.slice(0, 200),
      bucket: isTransfer ? 'living' : deriveMoneyBucket(catMapping.group),
      duplicateReason,
      ...(duplicateMatchType ? { duplicateMatchType } : {}),
      ...(duplicateOf ? { duplicateOf } : {}),
      ...(currency !== 'EUR'
        ? {
            currencyWarning: isBg
              ? `Валута ${currency} (ще се запише като EUR стойност)`
              : `Currency ${currency} (recorded numerically as EUR)`,
          }
        : {}),
    });
  });

  return {
    items,
    errors,
    totalRows: parsedUnknown.length,
    withinBatchDuplicates,
    alreadySavedDuplicates,
    monthCounts,
  };
}

export const JSON_IMPORT_EXAMPLE = JSON.stringify(
  [
    {
      date: '2026-12-10',
      time: '11:10',
      type: 'income',
      amount: 3551.03,
      currency: 'EUR',
      account: 'debit',
      category: 'salary',
      merchant: 'ЗАПЛАТИ И ПЕНСИИ КТ',
    },
    {
      date: '2026-12-14',
      time: '10:42',
      type: 'transfer',
      amount: -56.93,
      currency: 'EUR',
      account: 'debit',
      toAccount: 'revolut',
      category: 'transfer',
      merchant: 'Revolut 7809',
    },
    {
      date: '2026-12-18',
      time: '08:42',
      type: 'expense',
      amount: -49.95,
      currency: 'EUR',
      account: 'debit',
      category: 'groceries',
      merchant: 'KAUFLAND BULGARIA',
    },
  ],
  null,
  2
);
