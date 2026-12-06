import type { PaymentMethod } from '../types/store';

const CHECKOUT_DRAFT_KEY = 'tharun_scientific_checkout_draft_v1';

export interface CheckoutDraft {
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  line1: string;
  line2: string;
  city: string;
  stateName: string;
  pinCode: string;
  paymentMethod?: PaymentMethod;
  paymentReferenceId?: string;
  complianceRef: string;
  notes: string;
  updatedAt: string;
}

export function loadCheckoutDraft(): Partial<CheckoutDraft> | null {
  try {
    const raw =
      window.sessionStorage.getItem(CHECKOUT_DRAFT_KEY) ||
      window.localStorage.getItem(CHECKOUT_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CheckoutDraft>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function saveCheckoutDraft(draft: Omit<CheckoutDraft, 'updatedAt'>): void {
  const payload = JSON.stringify({
    ...draft,
    updatedAt: new Date().toISOString(),
  });
  try {
    window.sessionStorage.setItem(CHECKOUT_DRAFT_KEY, payload);
  } catch {
    // ignore sessionStorage quota
  }
  try {
    window.localStorage.setItem(CHECKOUT_DRAFT_KEY, payload);
  } catch {
    // ignore localStorage quota
  }
}

export function clearCheckoutDraft(): void {
  try {
    window.sessionStorage.removeItem(CHECKOUT_DRAFT_KEY);
  } catch {
    // ignore
  }
  try {
    window.localStorage.removeItem(CHECKOUT_DRAFT_KEY);
  } catch {
    // ignore
  }
}
