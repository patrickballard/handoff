import { createContext, useContext } from 'react';

export type Basket = { items: { id: string; qty: number }[]; total: number };
export const StoreContext = createContext<{ basket: Basket; clearBasket: () => void } | null>(null);

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreContext');
  return ctx;
}
