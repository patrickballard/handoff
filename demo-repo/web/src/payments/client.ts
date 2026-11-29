export const payments = {
  async charge(req: { amount: number; idempotencyKey: string }): Promise<{ ok: boolean; message: string }> {
    const res = await fetch('/api/payments/charge', { method: 'POST', headers: { 'Idempotency-Key': req.idempotencyKey }, body: JSON.stringify({ amount: req.amount }) });
    return res.ok ? { ok: true, message: '' } : { ok: false, message: 'Your card was declined.' };
  },
};
