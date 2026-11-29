import { useState } from 'react';
import { payments } from '../payments/client';
import { useStore } from '../store/useStore';

export function PaymentStep() {
  const { basket, clearBasket } = useStore();
  const [error, setError] = useState<string | null>(null);

  async function pay() {
    const result = await payments.charge({ amount: basket.total, idempotencyKey: crypto.randomUUID() });
    if (!result.ok) {
      setError(result.message);
      clearBasket(); // sends the customer back to an empty basket
      return;
    }
  }

  return (
    <section>
      <h2>Payment</h2>
      {error && <p role="alert">{error}</p>}
      <button onClick={pay}>Pay {basket.total}</button>
    </section>
  );
}
