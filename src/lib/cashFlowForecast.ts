import {
  BudgetGroup,
  MoneyBucket,
  PaymentAccount,
  Transaction,
  TransactionStatus,
} from '../types/budget';
import {
  ACCOUNT_ID_CREDIT,
  ACCOUNT_ID_DEBIT,
  computeAccountSummary,
} from './accounts';

export type ForecastHealthStatus = 'healthy' | 'low' | 'negative' | 'empty';

export interface BucketBreakdown {
  dailyLiving: {
    clearedSpent: number;
    upcomingPlanned: number;
    availableToSpend: number;
  };
  billsReserve: {
    clearedPaid: number;
    reservedUpcoming: number;
    totalMonthBills: number;
  };
  savingsAndGoals: {
    clearedSaved: number;
    upcomingScheduled: number;
    totalMonthSavings: number;
  };
  totalAllocatedPool: number;
  livingSharePct: number;
  billsSharePct: number;
  savingsSharePct: number;
}

export interface CashFlowForecastResult {
  monthKey: string;
  clearedIncome: number;
  clearedExpenses: number;
  clearedCashExpenses: number;
  clearedCreditExpenses: number;
  upcomingIncome: number;
  totalLoggedIncome: number;
  upcomingUnpaidBills: number;
  upcomingSavings: number;
  liquidCash: number;
  creditCardDebt: number;
  netWorth: number;
  currentBankBalance: number;
  projectedEndBalance: number;
  safeToSpend: number;
  remainingDaysInMonth: number;
  daysInMonth: number;
  dailyLivingAllowance: number;
  healthStatus: ForecastHealthStatus;
  buckets: BucketBreakdown;
}

export function round2Exact(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const sign = n < 0 ? -1 : 1;
  const rounded = sign * (Math.round((Math.abs(n) + Number.EPSILON) * 100) / 100);
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function deriveMoneyBucket(group: BudgetGroup): MoneyBucket {
  switch (group) {
    case 'bills':
      return 'bills';
    case 'savings':
      return 'savings';
    case 'income':
    case 'variable':
    default:
      return 'living';
  }
}

export function getDaysInMonth(monthKey: string): number {
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return 30;
  }
  return new Date(year, month, 0).getDate();
}

export function getRemainingDaysInMonth(
  monthKey: string,
  referenceDate: Date = new Date()
): number {
  const totalDays = getDaysInMonth(monthKey);
  const currentYear = referenceDate.getFullYear();
  const currentMonth = String(referenceDate.getMonth() + 1).padStart(2, '0');
  const currentKey = `${currentYear}-${currentMonth}`;

  if (monthKey === currentKey) {
    return Math.max(1, totalDays - referenceDate.getDate() + 1);
  }
  if (monthKey > currentKey) {
    return totalDays;
  }
  return Math.max(1, Math.min(totalDays, totalDays - 15));
}

export function calculateCashFlowForecast(params: {
  transactions: readonly Transaction[];
  monthKey: string;
  accounts?: readonly PaymentAccount[];
  referenceDate?: Date;
}): CashFlowForecastResult {
  let clearedIncome = 0;
  let clearedLiving = 0;
  let clearedBills = 0;
  let clearedSavings = 0;
  let clearedCashOutflows = 0;
  let clearedCreditOutflows = 0;

  let upcomingIncome = 0;
  let upcomingBills = 0;
  let upcomingLiving = 0;
  let upcomingSavings = 0;
  let nonTransferCount = 0;

  for (const tx of params.transactions) {
    // Internal transfers between own accounts do NOT count as income or expenses
    if (tx.isTransfer) {
      continue;
    }

    nonTransferCount += 1;
    const amount = round2Exact(Math.max(0, tx.amount));
    const bucket: MoneyBucket = tx.bucket ?? deriveMoneyBucket(tx.group);
    const status: TransactionStatus = tx.status ?? 'cleared';
    const accountId = tx.accountId || ACCOUNT_ID_DEBIT;

    if (tx.group === 'income') {
      if (status === 'cleared') {
        clearedIncome = round2Exact(clearedIncome + amount);
      } else {
        upcomingIncome = round2Exact(upcomingIncome + amount);
      }
      continue;
    }

    if (status === 'cleared') {
      if (accountId === ACCOUNT_ID_CREDIT) {
        clearedCreditOutflows = round2Exact(clearedCreditOutflows + amount);
      } else {
        clearedCashOutflows = round2Exact(clearedCashOutflows + amount);
      }

      if (bucket === 'bills') {
        clearedBills = round2Exact(clearedBills + amount);
      } else if (bucket === 'savings') {
        clearedSavings = round2Exact(clearedSavings + amount);
      } else {
        clearedLiving = round2Exact(clearedLiving + amount);
      }
    } else {
      if (bucket === 'bills') {
        upcomingBills = round2Exact(upcomingBills + amount);
      } else if (bucket === 'savings') {
        upcomingSavings = round2Exact(upcomingSavings + amount);
      } else {
        upcomingLiving = round2Exact(upcomingLiving + amount);
      }
    }
  }

  const clearedExpenses = round2Exact(clearedLiving + clearedBills + clearedSavings);

  // Use live account balances when provided (Debit + Cash for liquidCash, Credit balance for creditCardDebt)
  const accountSummary = params.accounts ? computeAccountSummary(params.accounts) : null;
  const liquidCash = accountSummary
    ? accountSummary.liquidCash
    : round2Exact(clearedIncome - clearedCashOutflows);
  const creditCardDebt = accountSummary
    ? accountSummary.creditDebt
    : clearedCreditOutflows;

  const netWorth = round2Exact(liquidCash - creditCardDebt);
  const currentBankBalance = netWorth;

  // 2. End-of-Month Projected Balance: Net Cash (after credit card debt) + Upcoming Income - Upcoming Unpaid Bills
  const totalLoggedIncome = round2Exact(clearedIncome + upcomingIncome);
  const upcomingUnpaidBills = round2Exact(upcomingBills + upcomingLiving);
  const projectedEndBalance = round2Exact(
    netWorth + upcomingIncome - upcomingUnpaidBills
  );

  // 3. Safe-to-Spend (Money Left to Live With): Projected Balance - Upcoming Scheduled Savings Transfers
  const safeToSpend = round2Exact(projectedEndBalance - upcomingSavings);

  // 4. Daily Living Allowance
  const daysInMonth = getDaysInMonth(params.monthKey);
  const remainingDaysInMonth = getRemainingDaysInMonth(params.monthKey, params.referenceDate);
  const dailyLivingAllowance =
    safeToSpend > 0 ? round2Exact(safeToSpend / remainingDaysInMonth) : 0;

  let healthStatus: ForecastHealthStatus = 'healthy';
  if (
    nonTransferCount === 0 &&
    params.transactions.length === 0 &&
    liquidCash === 0 &&
    creditCardDebt === 0
  ) {
    healthStatus = 'empty';
  } else if (safeToSpend < 0) {
    healthStatus = 'negative';
  } else if (safeToSpend < 150 || dailyLivingAllowance < 15) {
    healthStatus = 'low';
  }

  // 5. Bucket Balances
  const totalMonthSavings = round2Exact(clearedSavings + upcomingSavings);
  const livingPositive = Math.max(0, safeToSpend);
  const billsPositive = Math.max(0, upcomingUnpaidBills);
  const savingsPositive = Math.max(0, upcomingSavings);
  const totalAllocatedPool = round2Exact(livingPositive + billsPositive + savingsPositive);

  const livingSharePct =
    totalAllocatedPool > 0 ? Math.round((livingPositive / totalAllocatedPool) * 100) : 0;
  const billsSharePct =
    totalAllocatedPool > 0 ? Math.round((billsPositive / totalAllocatedPool) * 100) : 0;
  const savingsSharePct =
    totalAllocatedPool > 0
      ? Math.max(0, 100 - livingSharePct - billsSharePct)
      : 0;

  return {
    monthKey: params.monthKey,
    clearedIncome,
    clearedExpenses,
    clearedCashExpenses: clearedCashOutflows,
    clearedCreditExpenses: clearedCreditOutflows,
    upcomingIncome,
    totalLoggedIncome,
    upcomingUnpaidBills,
    upcomingSavings,
    liquidCash,
    creditCardDebt,
    netWorth,
    currentBankBalance,
    projectedEndBalance,
    safeToSpend,
    remainingDaysInMonth,
    daysInMonth,
    dailyLivingAllowance,
    healthStatus,
    buckets: {
      dailyLiving: {
        clearedSpent: clearedLiving,
        upcomingPlanned: upcomingLiving,
        availableToSpend: safeToSpend,
      },
      billsReserve: {
        clearedPaid: clearedBills,
        reservedUpcoming: upcomingBills,
        totalMonthBills: round2Exact(clearedBills + upcomingBills),
      },
      savingsAndGoals: {
        clearedSaved: clearedSavings,
        upcomingScheduled: upcomingSavings,
        totalMonthSavings,
      },
      totalAllocatedPool,
      livingSharePct,
      billsSharePct,
      savingsSharePct,
    },
  };
}
