// The day the card tests seed each past payment on, so the day the next one is expected.
export const CARD_PAYMENT_DAY = 25;

export function cardPaymentIsPastDue(): boolean {
  return new Date().getDate() > CARD_PAYMENT_DAY;
}

// The card page says a payment "comes around" its day, then "was expected" once that day has passed unseen.
export function nextPaymentReading({ amount, from }: { amount?: string; from: string }): RegExp {
  const about = amount ? amount.replace(/[$.]/g, "\\$&") : "\\$[\\d,.]+";
  const day = "around \\w{3} \\d+";
  return cardPaymentIsPastDue()
    ? new RegExp(`The payment of about (${about}) was expected ${day} from ${from}; not seen yet\\.`)
    : new RegExp(`The next payment, about (${about}), comes ${day} from ${from}\\.`);
}
