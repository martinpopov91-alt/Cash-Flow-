export type Language = 'en' | 'bg';
export type ThemeMode = 'light' | 'dark';
export type BudgetGroup = 'income' | 'bills' | 'variable' | 'savings';
export type MoneyBucket = 'living' | 'bills' | 'savings';
export type TransactionStatus = 'cleared' | 'upcoming';
export type HighlightType = 'none' | 'attention' | 'vault';

export type ActiveTab =
  | 'overview'
  | 'transactions'
  | 'ledger'
  | 'vaults'
  | 'trends';

export type AuthFlowStatus =
  | 'checking'
  | 'idle'
  | 'opening_popup'
  | 'verifying'
  | 'cancelled'
  | 'error';

export type RawCategoryGroup = 'variable' | 'fixed' | 'debt' | 'savings' | 'income';

export interface CategorySubitem {
  id: string;
  name: string;
  nameBg: string;
  icon: string;
}

export interface MainCategory {
  id: string;
  name: string;
  nameBg: string;
  group: RawCategoryGroup;
  color: string;
  icon: string;
  subcategories: CategorySubitem[];
}

export interface BudgetLineItem {
  id: string;
  group: BudgetGroup;
  key: string;
  labelEn: string;
  labelBg: string;
  dueDate: string;
  budgetAmount: number;
  actualAmount: number;
  isRecurring: boolean;
  highlightType: HighlightType;
  categoryId?: string;
  subcategoryId?: string;
}

export interface MonthlyBudget {
  monthKey: string; // YYYY-MM
  ownerId: string;
  year: number;
  month: number; // 1-12
  items: BudgetLineItem[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type AccountType = 'debit' | 'credit' | 'cash';

export interface PaymentAccount {
  id: string;
  name: string;
  type: AccountType;
  balance: number;
  creditLimit?: number;
}

export interface TransactionEntry {
  id: string;
  ownerId: string;
  monthKey: string;
  lineItemId: string;
  group: BudgetGroup;
  bucket: MoneyBucket;
  status: TransactionStatus;
  accountId: string;
  isTransfer?: boolean;
  toAccountId?: string;
  amount: number;
  note: string;
  date: string; // YYYY-MM-DD
  time?: string; // HH:MM
  categoryId?: string;
  subcategoryId?: string;
  subcategoryNameEn?: string;
  subcategoryNameBg?: string;
  createdAt?: unknown;
}

export type Transaction = TransactionEntry;


export interface UserSettings {
  uid: string;
  language: Language;
  theme: ThemeMode;
  currency: 'EUR';
  defaultSeeded: boolean;
  updatedAt?: unknown;
}

export interface MonthlyTotals {
  incomeBudget: number;
  incomeActual: number;
  billsBudget: number;
  billsActual: number;
  variableBudget: number;
  variableActual: number;
  savingsBudget: number;
  savingsActual: number;
  totalExpensesBudget: number;
  totalExpensesActual: number;
  remainingBudget: number;
  remainingActual: number;
  savingsRateBudget: number;
  savingsRateActual: number;
}
