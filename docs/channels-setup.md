# Farmer channels: SMS, USSD and WhatsApp

Agrivouch reaches farmers through three channels:

- **SMS** (Africa's Talking): delivery receipts and compliance alerts.
- **USSD** (Africa's Talking): farmers dial in to see their spray records, last delivery and payment, check whether a product is safe for their crop, see and withdraw consents, or switch language.
- **WhatsApp** (Meta Cloud API): farmers ask questions and get advisory replies.

Every message, in or out, is stored in the `messages` table. Officers can see a farmer's history under **Farmers → (click a farmer) → Messages**.

All settings live in `backend/.env`. Never commit that file.

## Modes

`SMS_MODE` and `WHATSAPP_MODE` each take one of three values:

| Mode | What happens | Status stored |
|---|---|---|
| `disabled` (default) | Nothing is sent. The message is only recorded. | `logged` |
| `sandbox` | Sent to the provider's test environment. | `sent` or `failed` |
| `live` | Sent for real and billed by the provider. | `sent` or `failed` |

Any other value counts as `disabled`. When a send fails, the provider's error is stored in `messages.error`; officers see it by hovering over the status badge. A failed send never blocks the delivery or compliance check that triggered it.

## SMS (Africa's Talking)

```
SMS_MODE=sandbox            # then live once tested
AT_USERNAME=sandbox         # your AT app username in live mode
AT_API_KEY=<from the AT dashboard>
AT_SENDER_ID=               # optional; your approved alphanumeric sender ID, live only
```

- Sandbox messages go to `api.sandbox.africastalking.com`. Watch them arrive in the AT simulator at <https://simulator.africastalking.com>.
- Phone numbers are normalised to `+2547XXXXXXXX` or `+2541XXXXXXXX`. A farmer without a valid Kenyan number gets a `failed` row with the error `no valid phone`.
- If `AT_API_KEY` is empty in sandbox or live mode, rows are stored as `failed` with the error `credentials missing`.

## USSD (Africa's Talking)

```
USSD_CALLBACK_KEY=<long random string, e.g. openssl rand -hex 24>
```

1. In the AT dashboard, open **USSD → Create channel** and pick a service code (for example `*384*123#`).
2. Set the callback URL to:

   ```
   https://<your-host>/api/channels/ussd?key=<USSD_CALLBACK_KEY>
   ```

   The key is checked on every request; a request without the right key gets `403`. The endpoint allows 120 requests a minute per IP address.
3. Farmers are matched by the last 9 digits of the phone number they dial from. If the same number is registered with more than one exporter, the farmer is asked to pick one first. Unregistered numbers get a short "not registered" message in both Swahili and English.

Menu (in the farmer's language; option 5 switches between Swahili and English):

```
1. My records                  (last sprays)
2. Last delivery & payment
3. Check a product             (type an active ingredient; replies SAFE / CAUTION / DANGER for the farmer's crop)
4. Consent                     (lists consents; 1 = stop sharing my name publicly)
5. Kiswahili/English
```

Withdrawing public-profile consent (4 then 1) records a `consent.revoked` event in the ledger with `via: ussd`.

To test without a phone, use the AT simulator, or:

```
curl -X POST "http://localhost:4000/api/channels/ussd?key=$USSD_CALLBACK_KEY" \
  -d sessionId=test1 -d serviceCode='*384*123#' -d phoneNumber=+254711000001 -d text=1
```

## WhatsApp (Meta Cloud API)

```
WHATSAPP_MODE=sandbox
WA_TOKEN=<permanent system-user access token>
WA_PHONE_ID=<phone number ID from WhatsApp → API setup>
WA_VERIFY_TOKEN=<any random string you choose>
WA_APP_SECRET=<App settings → Basic → App secret>
```

1. Create a Meta app of type **Business** and add the **WhatsApp** product. Meta gives you a test number; use that in `sandbox` mode.
2. Under **WhatsApp → Configuration → Webhook**, set:
   - Callback URL: `https://<your-host>/api/channels/whatsapp`
   - Verify token: the value of `WA_VERIFY_TOKEN`
3. Click **Verify and save**. Meta calls `GET /api/channels/whatsapp` with your token, and Agrivouch answers the challenge.
4. Subscribe to the **messages** field.
5. Every POST from Meta is checked against `X-Hub-Signature-256` using `WA_APP_SECRET`. Unsigned or wrongly signed requests get `403`. A message Meta sends twice is stored only once.

Replies go only to registered farmers, and only within Meta's 24-hour customer-service window, which opens when the farmer messages first. Starting a conversation yourself (for example, sending receipts over WhatsApp) needs approved message templates. That isn't wired up yet, so receipts and alerts go by SMS.

## Going live: checklist

- [ ] The AT account is topped up and the sender ID is approved (it can take a few days).
- [ ] `SMS_MODE=live`, and `AT_USERNAME` is the live app username, not `sandbox`.
- [ ] The USSD service code is live and the callback URL uses HTTPS and the production key.
- [ ] The Meta app is in Live mode with a verified business and a production number.
- [ ] Send one receipt to your own phone and check that the **Messages** tab shows it as `sent`.
