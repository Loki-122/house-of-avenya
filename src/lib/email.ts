/**
 * Order email notifications for HOUSE OF AVENYA.
 *
 * Two separate emails are sent after a successful payment confirmation:
 *  1. Customer order confirmation — sent to the customer's order email.
 *  2. Admin new-order notification — sent to the configured business email.
 *
 * All configuration is read from environment variables (never modified):
 *   RESEND_API_KEY — Resend API key
 *   ADMIN_EMAIL    — store owner / business recipient
 *
 * If either is missing, the function logs a structured warning and returns
 * without throwing — order confirmation must never fail because email is
 * unavailable.
 */

export interface OrderLineItem {
  productName: string;
  size: string | null;
  color: string | null;
  quantity: number;
  price: number; // unit price in rupees
  itemTotal: number; // price * quantity in rupees
}

export interface CustomerOrderEmailPayload {
  orderNumber: string;
  orderId: string;
  customerEmail: string;
  customerName: string | null;
  paymentStatus: string;
  items: OrderLineItem[];
  subtotal: number;
  shippingCost: number;
  discountAmount: number;
  total: number;
  shippingAddress: {
    name?: string | null;
    line1?: string | null;
    line2?: string | null;
    city?: string | null;
    state?: string | null;
    postalCode?: string | null;
    country?: string | null;
    phone?: string | null;
  } | null;
  estimatedDeliveryDate: string | null;
}

export interface AdminOrderEmailPayload {
  orderNumber: string;
  orderId: string;
  customerName: string | null;
  customerEmail: string;
  customerPhone: string | null;
  paymentStatus: string;
  items: OrderLineItem[];
  shippingAddress: {
    name?: string | null;
    line1?: string | null;
    line2?: string | null;
    city?: string | null;
    state?: string | null;
    postalCode?: string | null;
    country?: string | null;
    phone?: string | null;
  } | null;
  subtotal: number;
  shippingCost: number;
  discountAmount: number;
  total: number;
}

const BRAND_NAME = 'HOUSE OF AVENYA';
const FROM_EMAIL = 'House of Avenya <orders@houseofavenya.in>';
const RESEND_API_URL = 'https://api.resend.com/emails';

function formatMoney(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}

function safeAddressField(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function formatAddress(addr: CustomerOrderEmailPayload['shippingAddress']): string {
  if (!addr) return 'Not provided';
  const lines: string[] = [];
  const name = safeAddressField(addr.name);
  const line1 = safeAddressField(addr.line1);
  const line2 = safeAddressField(addr.line2);
  const city = safeAddressField(addr.city);
  const state = safeAddressField(addr.state);
  const postalCode = safeAddressField(addr.postalCode);
  const country = safeAddressField(addr.country);
  const phone = safeAddressField(addr.phone);

  if (name) lines.push(name);
  if (line1) lines.push(line1);
  if (line2) lines.push(line2);
  if (city || state || postalCode) {
    lines.push([city, state, postalCode].filter(Boolean).join(' '));
  }
  if (country) lines.push(country);
  if (phone) lines.push(`Phone: ${phone}`);
  if (lines.length === 0) return 'Not provided';
  return lines.join('<br>');
}

export function estimatedDeliveryDate(createdAt: string): string {
  // Estimate: 7 days from order date. Clearly labeled as an estimate.
  const d = new Date(createdAt);
  d.setDate(d.getDate() + 7);
  return d.toLocaleDateString('en-IN', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

/**
 * Shared HTML shell for order emails.
 */
function shell(title: string, bodyHtml: string, preheader?: string): string {
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
</head>
<body style="margin:0; padding:0; font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; background-color:#faf6f1; color:#2d2018;">
  ${preheader ? `<div style="display:none; font-size:1px; color:#faf6f1; line-height:1px; max-height:0; max-width:0; opacity:0; overflow:hidden;">${preheader}</div>` : ''}
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#faf6f1;">
    <tr>
      <td align="center" style="padding:24px 12px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:640px; background-color:#ffffff; border-radius:12px; overflow:hidden; box-shadow:0 4px 12px rgba(0,0,0,0.06);">
          <!-- Header -->
          <tr>
            <td align="center" style="background-color:#3e2723; padding:32px 24px;">
              <h1 style="margin:0; font-size:24px; letter-spacing:0.12em; text-transform:uppercase; color:#f5ede4; font-weight:600;">${BRAND_NAME}</h1>
              <p style="margin:4px 0 0; font-size:11px; letter-spacing:0.16em; text-transform:uppercase; color:#bcaaa4; font-weight:400;">Hand-finished in India</p>
            </td>
          </tr>
          <!-- Body -->
          <tr>
            <td style="padding:32px 24px;">
              ${bodyHtml}
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td align="center" style="padding:24px; border-top:1px solid #e8dccf;">
              <p style="margin:0; font-size:11px; color:#8a7568; text-align:center;">
                ${BRAND_NAME} &bull; orders@houseofavenya.in &bull; This is an automated transactional email.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`;
}

function lineItemRows(items: OrderLineItem[]): string {
  if (items.length === 0) {
    return `<tr><td colspan="6" style="padding:16px; text-align:center; color:#8a7568;">No items found.</td></tr>`;
  }
  return items
    .map(
      (item) => `
    <tr>
      <td style="padding:12px 8px; border-bottom:1px solid #f0e6db; font-size:14px; color:#2d2018;">${escapeHtml(item.productName)}</td>
      <td style="padding:12px 8px; border-bottom:1px solid #f0e6db; font-size:13px; color:#6b584c;">${item.size ?? '—'}</td>
      <td style="padding:12px 8px; border-bottom:1px solid #f0e6db; font-size:13px; color:#6b584c;">${item.color ?? '—'}</td>
      <td style="padding:12px 8px; border-bottom:1px solid #f0e6db; font-size:14px; color:#2d2018; text-align:center;">${item.quantity}</td>
      <td style="padding:12px 8px; border-bottom:1px solid #f0e6db; font-size:14px; color:#2d2018; text-align:right;">${formatMoney(item.price)}</td>
      <td style="padding:12px 8px; border-bottom:1px solid #f0e6db; font-size:14px; color:#2d2018; text-align:right; font-weight:600;">${formatMoney(item.itemTotal)}</td>
    </tr>
  `,
    )
    .join('');
}

function escapeHtml(text: string | null | undefined): string {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function statusBadge(status: string): string {
  const color = status.toLowerCase() === 'paid' || status.toLowerCase() === 'confirmed' ? '#2e7d32' : '#b3402e';
  return `<span style="display:inline-block; padding:4px 10px; border-radius:12px; background-color:${color}; color:#ffffff; font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:0.06em;">${escapeHtml(status)}</span>`;
}

/**
 * Send order confirmation email to the customer.
 */
export async function sendCustomerOrderConfirmationEmail(
  payload: CustomerOrderEmailPayload,
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    console.error(
      JSON.stringify({
        scope: 'email.customer_order_confirmation',
        event: 'skipped',
        reason: 'missing_resend_api_key',
        orderId: payload.orderId,
      }),
    );
    throw new Error('missing_resend_api_key');
  }

  const itemRows = lineItemRows(payload.items);
  const addressHtml = payload.shippingAddress ? formatAddress(payload.shippingAddress) : 'Not provided';
  const delivery = payload.estimatedDeliveryDate
    ? `<p style="margin:6px 0 0; font-size:13px; color:#2e7d32;"><strong>Estimated delivery:</strong> ${escapeHtml(payload.estimatedDeliveryDate)}</p>`
    : '';

  const bodyHtml = `
    <h2 style="margin:0 0 16px; font-size:20px; color:#3e2723; letter-spacing:0.04em;">Thank you for your order</h2>
    <p style="margin:0 0 4px; font-size:15px; color:#4a3a30;">Your order <strong>${escapeHtml(payload.orderNumber)}</strong> has been confirmed.</p>
    <p style="margin:0 0 20px; font-size:13px; color:#6b584c;">Order ID: ${escapeHtml(payload.orderId)} &nbsp;|&nbsp; ${statusBadge(payload.paymentStatus)}</p>

    <p style="margin:0 0 8px; font-size:13px; color:#6b584c; text-transform:uppercase; letter-spacing:0.1em;">Order Summary</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse; margin-bottom:20px;">
      <thead>
        <tr style="border-bottom:2px solid #3e2723;">
          <th style="padding:12px 8px; text-align:left; font-size:12px; color:#8a7568; text-transform:uppercase;">Product</th>
          <th style="padding:12px 8px; text-align:left; font-size:12px; color:#8a7568; text-transform:uppercase;">Size</th>
          <th style="padding:12px 8px; text-align:left; font-size:12px; color:#8a7568; text-transform:uppercase;">Colour</th>
          <th style="padding:12px 8px; text-align:center; font-size:12px; color:#8a7568; text-transform:uppercase;">Qty</th>
          <th style="padding:12px 8px; text-align:right; font-size:12px; color:#8a7568; text-transform:uppercase;">Price</th>
          <th style="padding:12px 8px; text-align:right; font-size:12px; color:#8a7568; text-transform:uppercase;">Total</th>
        </tr>
      </thead>
      <tbody>${itemRows}</tbody>
    </table>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse; margin-bottom:24px;">
      <tr>
        <td style="padding:8px 0; font-size:14px; color:#6b584c; border-bottom:1px solid #f0e6db;">Subtotal</td>
        <td style="padding:8px 0; font-size:14px; color:#2d2018; text-align:right; border-bottom:1px solid #f0e6db;">${formatMoney(payload.subtotal)}</td>
      </tr>
      <tr>
        <td style="padding:8px 0; font-size:14px; color:#6b584c; border-bottom:1px solid #f0e6db;">Shipping</td>
        <td style="padding:8px 0; font-size:14px; color:#2d2018; text-align:right; border-bottom:1px solid #f0e6db;">${payload.shippingCost === 0 ? 'Free' : formatMoney(payload.shippingCost)}</td>
      </tr>
      <tr>
        <td style="padding:8px 0; font-size:14px; color:#6b584c; border-bottom:1px solid #f0e6db;">Discount</td>
        <td style="padding:8px 0; font-size:14px; color:#2d2018; text-align:right; border-bottom:1px solid #f0e6db;">-${formatMoney(payload.discountAmount)}</td>
      </tr>
      <tr>
        <td style="padding:12px 0 8px; font-size:16px; color:#2d2018; font-weight:700; border-top:2px solid #3e2723;">Total Paid</td>
        <td style="padding:12px 0 8px; font-size:18px; color:#2e7d32; text-align:right; font-weight:700; border-top:2px solid #3e2723;">${formatMoney(payload.total)}</td>
      </tr>
    </table>

    <p style="margin:0 0 8px; font-size:13px; color:#6b584c; text-transform:uppercase; letter-spacing:0.1em;">Delivery Address</p>
    <p style="margin:0 0 20px; font-size:14px; color:#2d2018; line-height:1.6;">${addressHtml}</p>
    ${delivery}

    <p style="margin:24px 0 0; font-size:13px; color:#8a7568; text-align:center;">
      Questions about your order? Reply to this email or contact us at orders@houseofavenya.in
    </p>
  `;

  const html = shell(
    `Order Confirmed — ${payload.orderNumber}`,
    bodyHtml,
    `Your ${BRAND_NAME} order ${payload.orderNumber} is confirmed`,
  );

   const resendBody = {
     from: FROM_EMAIL,
     to: [payload.customerEmail],
     subject: `Order Confirmed — ${payload.orderNumber}`,
     html,
   };

   try {
     const response = await fetch(RESEND_API_URL, {
       method: 'POST',
       headers: {
         Authorization: `Bearer ${apiKey}`,
         'Content-Type': 'application/json',
         'Idempotency-Key': `${payload.orderId}-customer`,
       },
       body: JSON.stringify(resendBody),
     });

     if (!response.ok) {
       const errorText = await response.text();
       console.error(
         JSON.stringify({
           scope: 'email.customer_order_confirmation',
           event: 'provider_error',
           status: response.status,
           reason: errorText,
           orderId: payload.orderId,
         }),
       );
       throw new Error(`resend_provider_error:${response.status}`);
     }
   } catch (err) {
     console.error(
       JSON.stringify({
         scope: 'email.customer_order_confirmation',
         event: 'send_error',
         reason: err instanceof Error ? err.message : String(err),
         orderId: payload.orderId,
       }),
     );
     throw err instanceof Error ? err : new Error(String(err));
   }
 }

/**
 * Send new-order notification to the store owner / business email.
 */
export async function sendAdminNewOrderEmail(payload: AdminOrderEmailPayload): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const adminEmail = process.env.ADMIN_EMAIL?.trim();

  if (!apiKey) {
    console.error(
      JSON.stringify({
        scope: 'email.admin_new_order',
        event: 'skipped',
        reason: 'missing_resend_api_key',
        orderId: payload.orderId,
      }),
    );
    throw new Error('missing_resend_api_key');
  }

  if (!adminEmail) {
    console.error(
      JSON.stringify({
        scope: 'email.admin_new_order',
        event: 'skipped',
        reason: 'missing_admin_email',
        orderId: payload.orderId,
      }),
    );
    throw new Error('missing_admin_email');
  }

  const itemRows = lineItemRows(payload.items);
  const addressHtml = payload.shippingAddress ? formatAddress(payload.shippingAddress) : 'Not provided';

  const bodyHtml = `
    <h2 style="margin:0 0 16px; font-size:20px; color:#3e2723; letter-spacing:0.04em;">New Order Received</h2>
    <p style="margin:0 0 4px; font-size:15px; color:#4a3a30;">A new order has been placed and paid.</p>
    <p style="margin:0 0 20px; font-size:13px; color:#6b584c;">Order <strong>${escapeHtml(payload.orderNumber)}</strong> &nbsp;|&nbsp; ID: ${escapeHtml(payload.orderId)} &nbsp;|&nbsp; ${statusBadge(payload.paymentStatus)}</p>

    <p style="margin:0 0 8px; font-size:13px; color:#6b584c; text-transform:uppercase; letter-spacing:0.1em;">Customer</p>
    <p style="margin:0 0 20px; font-size:14px; color:#2d2018; line-height:1.6;">
      ${escapeHtml(payload.customerName ?? 'Guest')}<br>
      ${escapeHtml(payload.customerEmail)}<br>
      ${payload.customerPhone ? escapeHtml(payload.customerPhone) + '<br>' : ''}
    </p>

    <p style="margin:0 0 8px; font-size:13px; color:#6b584c; text-transform:uppercase; letter-spacing:0.1em;">Order Items</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse; margin-bottom:20px;">
      <thead>
        <tr style="border-bottom:2px solid #3e2723;">
          <th style="padding:12px 8px; text-align:left; font-size:12px; color:#8a7568; text-transform:uppercase;">Product</th>
          <th style="padding:12px 8px; text-align:left; font-size:12px; color:#8a7568; text-transform:uppercase;">Size</th>
          <th style="padding:12px 8px; text-align:left; font-size:12px; color:#8a7568; text-transform:uppercase;">Colour</th>
          <th style="padding:12px 8px; text-align:center; font-size:12px; color:#8a7568; text-transform:uppercase;">Qty</th>
          <th style="padding:12px 8px; text-align:right; font-size:12px; color:#8a7568; text-transform:uppercase;">Price</th>
          <th style="padding:12px 8px; text-align:right; font-size:12px; color:#8a7568; text-transform:uppercase;">Total</th>
        </tr>
      </thead>
      <tbody>${itemRows}</tbody>
    </table>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse; margin-bottom:24px;">
      <tr>
        <td style="padding:8px 0; font-size:14px; color:#6b584c; border-bottom:1px solid #f0e6db;">Subtotal</td>
        <td style="padding:8px 0; font-size:14px; color:#2d2018; text-align:right; border-bottom:1px solid #f0e6db;">${formatMoney(payload.subtotal)}</td>
      </tr>
      <tr>
        <td style="padding:8px 0; font-size:14px; color:#6b584c; border-bottom:1px solid #f0e6db;">Shipping</td>
        <td style="padding:8px 0; font-size:14px; color:#2d2018; text-align:right; border-bottom:1px solid #f0e6db;">${payload.shippingCost === 0 ? 'Free' : formatMoney(payload.shippingCost)}</td>
      </tr>
      <tr>
        <td style="padding:8px 0; font-size:14px; color:#6b584c; border-bottom:1px solid #f0e6db;">Discount</td>
        <td style="padding:8px 0; font-size:14px; color:#2d2018; text-align:right; border-bottom:1px solid #f0e6db;">-${formatMoney(payload.discountAmount)}</td>
      </tr>
      <tr>
        <td style="padding:12px 0 8px; font-size:16px; color:#2d2018; font-weight:700; border-top:2px solid #3e2723;">Total Paid</td>
        <td style="padding:12px 0 8px; font-size:18px; color:#2e7d32; text-align:right; font-weight:700; border-top:2px solid #3e2723;">${formatMoney(payload.total)}</td>
      </tr>
    </table>

    <p style="margin:0 0 8px; font-size:13px; color:#6b584c; text-transform:uppercase; letter-spacing:0.1em;">Shipping Address</p>
    <p style="margin:0 0 24px; font-size:14px; color:#2d2018; line-height:1.6;">${addressHtml}</p>

    <p style="margin:0 0 0; font-size:13px; color:#8a7568; text-align:center;">
      View and manage orders in the admin dashboard.
    </p>
  `;

  const html = shell(
    `New Order Received — ${payload.orderNumber}`,
    bodyHtml,
    `New order ${payload.orderNumber} received at ${BRAND_NAME}`,
  );

   const resendBody = {
     from: FROM_EMAIL,
     to: [adminEmail],
     subject: `New Order Received — ${BRAND_NAME}`,
     html,
   };

   try {
     const response = await fetch(RESEND_API_URL, {
       method: 'POST',
       headers: {
         Authorization: `Bearer ${apiKey}`,
         'Content-Type': 'application/json',
         'Idempotency-Key': `${payload.orderId}-admin`,
       },
       body: JSON.stringify(resendBody),
     });

     if (!response.ok) {
       const errorText = await response.text();
       console.error(
         JSON.stringify({
           scope: 'email.admin_new_order',
           event: 'provider_error',
           status: response.status,
           reason: errorText,
           orderId: payload.orderId,
         }),
       );
       throw new Error(`resend_provider_error:${response.status}`);
     }
   } catch (err) {
     console.error(
       JSON.stringify({
         scope: 'email.admin_new_order',
         event: 'send_error',
         reason: err instanceof Error ? err.message : String(err),
         orderId: payload.orderId,
       }),
     );
     throw err instanceof Error ? err : new Error(String(err));
   }
 }
