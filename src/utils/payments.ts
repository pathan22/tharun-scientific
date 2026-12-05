import type { PaymentMethod, PaymentStatus } from '../types/store';

export function formatPaymentMethodLabel(method: PaymentMethod | string): string {
  switch (method) {
    case 'upi_qr':
      return 'UPI QR Payment';
    case 'cod':
      return 'Cash on Delivery (COD)';
    case 'quote_request':
      return 'Quote / Institutional PO';
    case 'online_upi':
    case 'online_qr':
    case 'online_card':
    case 'online_netbanking':
      return 'Online Payment (Legacy)';
    default:
      return String(method);
  }
}

export function formatPaymentStatusLabel(status: PaymentStatus | string): string {
  switch (status) {
    case 'payment_verification_pending':
      return 'Payment Verification Pending';
    case 'paid_verified':
      return 'Confirmed';
    case 'payment_rejected':
      return 'Rejected';
    case 'pending_cod':
      return 'Pending COD';
    case 'quote_requested':
      return 'Quote / PO Requested';
    case 'awaiting_gateway_payment':
    case 'test_mode_unpaid':
      return 'Payment Verification Pending';
    case 'payment_failed':
      return 'Rejected';
    default:
      return String(status).replace(/_/g, ' ');
  }
}

export function isManualUpiMethod(method: PaymentMethod | string): boolean {
  return method === 'upi_qr';
}
