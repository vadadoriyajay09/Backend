# Guest checkout and SMS sign-in

Deploy the API before the storefront. The frontend uses the existing API base URL.
Cart previews and coupon previews work without authentication. Cart merge and order
creation require a customer token. Anonymous carts store product IDs and quantities
on the current browser, with a maximum of 50 distinct products.

Before deployment, check for duplicate customer_id values in the carts collection.
Reconcile duplicate carts before creating the unique customer_id index. Confirm MongoDB
has created this index, the unique customer index on smsidentities and the expires
TTL index on smschallenges. Retain the cart document when clearing items so retries
can be recognized.

## Enable SMS

Create a Twilio Verify service for SMS. Configure the following secrets on the API server only.

- TWILIO_ACCOUNT_SID
- TWILIO_AUTH_TOKEN
- TWILIO_VERIFY_SERVICE_SID

Keep JWT_SECRET_KEY and Resend email configuration in place. Restart the API after changes.
With any Twilio setting missing, only the existing login methods appear. No WhatsApp
channel is requested. Configure [Verify Geo Permissions](https://www.twilio.com/docs/verify/preventing-toll-fraud/verify-geo-permissions)
for intended markets, confirm sender requirements and pricing, enable fraud protection
and spending alerts, and verify the proxy configuration supplies the correct client IP.
Test delivery on real numbers in each target market. The country selector covers
international calling codes. Shipping addresses use country-specific postal and region requirements. India supports
PIN lookup with manual entry as a fallback. Keep utils/shipping.js in sync with the
storefront copy. International rates, customs, and delivery eligibility are separate
from address validation. Current orders still use per-product shipping charges in INR.

The first SMS sign-in verifies an email to link the account. Subsequent SMS sign-ins
use the verified identity, independent of editable profile contact information.
Each account has one SMS identity. Changing the profile contact does not transfer login
access. For a lost number, use email and have support remove the old SMS identity after
confirming ownership before linking a replacement.

## Local integration check

Run in a development checkout with Node 22.

    npm install --no-save --package-lock=false mongodb-memory-server-core@10
    node scripts/check-guest-checkout.js

The test uses ephemeral MongoDB and mocked delivery. The first run downloads a MongoDB binary.
