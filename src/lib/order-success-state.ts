export type PaymentDisplayState = 'success' | 'pending' | 'failed';

export function getOrderSuccessState(paymentStatus: string): PaymentDisplayState {
  if (paymentStatus === 'paid') return 'success';
  if (paymentStatus === 'failed') return 'failed';
  return 'pending';
}
