import { getSetting } from './db.js';

/** Business details used on invoices, policies and support pages. Dashboard settings win; server env values are the fallback. */
export async function businessDetails() {
  const s = async (k: string) => String((await getSetting<string>(k).catch(() => '')) ?? '').trim();
  const env = (k: string) => (process.env[k] || '').trim();
  const settingPhone = await s('support_phone');
  const brand = (await s('business_name')) || 'Dr Solar';
  return {
    brand,
    legalName: (await s('legal_name')) || env('LEGAL_BUSINESS_NAME') || brand,
    address: (await s('legal_address')) || env('LEGAL_ADDRESS') || 'Udaipur, Rajasthan, India',
    phone: settingPhone && settingPhone !== '+91 90000 00000' ? settingPhone : env('SUPPORT_PHONE') || settingPhone,
    email: (await s('support_email')) || env('SUPPORT_EMAIL'),
    grievanceOfficer: await s('grievance_officer'),
    gstin: (await s('invoice_gstin')).toUpperCase(),
  };
}

const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** Checks a GST number's format and its built-in check character, which catches almost every typing mistake. */
export function isValidGstin(v: string): boolean {
  const g = v.trim().toUpperCase();
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(g)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = B36.indexOf(g[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return B36[(36 - (sum % 36)) % 36] === g[14];
}

export const DEFAULT_TERMS = `## About these terms
These terms apply when you use the {brand} app or book a visit with {legal_name}. By booking, you agree to them.

## Bookings
- Choose a service, date and time slot in the app. A booking is confirmed once a technician is assigned.
- Please give the right address and map location, safe access to the roof, and a water connection if you marked one as available.
- An adult should be present. Share the 4-digit start code only when the technician has arrived.

## Prices and payment
- The price shown when booking is an estimate based on your number of panels.
- We send the final price in the app. Nothing is payable until you approve it.
- Extra work is charged only after you approve it.
- You can pay the technician by cash or UPI, or online when that option is available. An invoice is available in the app after payment.

## If the work is not right
- Check the before and after photos and report a problem in the app. If the work was not done properly, we will visit again free of charge.
- Please report a problem within 7 days of the visit.

## AMC plans
- A plan covers the visits listed in it for its period. Parts and extra work are charged separately, with your approval.
- Visits must be used within the plan period.

## Responsibility
- Our technicians take reasonable care of your system. Tell us within 48 hours if you believe something was damaged during a visit.
- We are not responsible for faults that already existed, normal wear, or low generation caused by weather, shade or equipment failure.

## Your account
- Keep your phone number and address up to date. We may close accounts used for false bookings or abuse.

## Law
These terms follow the laws of India. Disputes are subject to the courts at Udaipur, Rajasthan.`;

export const DEFAULT_CANCELLATION = `## Cancelling a visit
- You can cancel free of charge in the app at any time before the technician sets out.
- You can pick a new time in the app until a technician is assigned. After that, please call us to change it.
- Once the technician is on the way or has started, please call us to cancel.

## If we miss your slot
If we cannot send a technician in your slot, you can pick a new time or cancel. You pay nothing.

## Refunds
- If you paid online and the visit is cancelled before work starts, we refund the full amount.
- Approved refunds go back to the original payment method, usually within 5 to 7 working days. Cash payments are refunded by UPI or bank transfer.
- Completed work is not refunded. If it was not done properly, we visit again free of charge.

## AMC plans
To cancel a plan, contact us. We refund the price of visits not yet used.`;

/** Policy text for display: the owner's version from the dashboard, or the default, with the business name filled in. */
export async function policyText(kind: 'terms' | 'cancellation') {
  const d = await businessDetails();
  const own = String((await getSetting<string>(`${kind}_text`).catch(() => '')) ?? '').trim();
  return (own || (kind === 'terms' ? DEFAULT_TERMS : DEFAULT_CANCELLATION)).replace(/\{brand\}/g, d.brand).replace(/\{legal_name\}/g, d.legalName);
}
