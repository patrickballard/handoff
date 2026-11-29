// Sample issues and decisions. Used by the tests, by `npm run demo`, and by
// the "Load sample issues" button so a judge can try Handoff in one click.
// Every sample issue gets the label "handoff-sample" so it is easy to find and delete.

export const SAMPLE_LABEL = 'handoff-sample';

export const DEMO_ISSUES = [
  {
    ref: 'retry',
    summary: 'Let customers retry a failed card payment without losing their basket',
    type: 'Story',
    priority: 'High',
    assignToMe: true,
    labels: ['payments', 'checkout'],
    description: [
      'When a card payment fails at checkout we send customers back to an empty basket. About 4% of payments fail first time, and most of those customers leave.',
      '',
      'The retry should happen on the payment step itself, in `web/src/checkout/PaymentStep.tsx`, using the existing payments client.',
      '',
      '## Acceptance criteria',
      '[ ] A failed payment shows the error and a "Try again" button on the same page',
      '[ ] The basket and delivery details are kept after a failure',
      '[ ] Retrying uses the same idempotency key so a customer is never charged twice',
      '[ ] Tests cover a decline followed by a successful retry',
      '',
      '## Out of scope',
      '- Changing payment providers',
      '- Saved cards',
    ].join('\n'),
    comment: 'Design for the error state is in Figma, frame "Payment failed v2".',
  },
  {
    ref: 'vague',
    summary: 'Fix checkout',
    type: 'Bug',
    priority: 'Highest',
    labels: [],
    description: 'Checkout is broken for some people.',
  },
  {
    ref: 'redux',
    summary: 'Add Redux store for the basket so state survives page reloads',
    type: 'Story',
    priority: 'Medium',
    assignToMe: true,
    labels: ['checkout', 'frontend'],
    description: [
      'The basket loses its contents when the page reloads. Add a Redux store for basket state in `web/src/basket/` and persist it, so customers keep their basket.',
      '',
      '## Acceptance criteria',
      '[ ] Basket survives a full page reload',
      '[ ] Works when logged out',
    ].join('\n'),
  },
  {
    ref: 'dates',
    summary: 'Order confirmation email shows the wrong delivery date for Saturday orders',
    type: 'Bug',
    priority: 'Medium',
    assignToMe: true,
    labels: ['email'],
    blockedBy: 'shipping',
    description: [
      'Orders placed on Saturday show Monday as the delivery date, but they are delivered Tuesday.',
      '',
      '## Steps to reproduce',
      '1. Place an order on a Saturday with standard delivery',
      '2. Open the confirmation email',
      '',
      '## Expected',
      'Delivery date shows Tuesday',
      '',
      '## Actual',
      'Delivery date shows Monday',
    ].join('\n'),
  },
  {
    ref: 'shipping',
    summary: 'Move delivery date calculation into the shipping service',
    type: 'Task',
    priority: 'Medium',
    labels: ['shipping'],
    startProgress: true,
    description: 'Today the web app, the emails and the shipping service each work out delivery dates. Move it all into the shipping service and expose it on `/api/shipping/estimate`.',
  },
];

export const DEMO_DECISIONS = [
  {
    title: 'No Redux for client state',
    decision: 'Do not use Redux for new client state. Use React context plus the existing useStore hook.',
    rationale: 'Redux doubled our bundle size for checkout in 2025 and only two people knew it well.',
    tags: ['frontend', 'state', 'checkout'],
  },
  {
    title: 'Payments must be idempotent',
    decision: 'Every payment request carries an idempotency key generated once per checkout attempt and reused on retry.',
    rationale: 'Double charges in March 2026 cost us refunds and trust.',
    tags: ['payments', 'checkout', 'backend'],
  },
  {
    title: 'Dates come from the shipping service',
    decision: 'Delivery dates are calculated only by the shipping service. Emails and the web app never compute them locally.',
    rationale: 'Three copies of the date logic disagreed with each other.',
    tags: ['email', 'shipping', 'dates'],
  },
];
