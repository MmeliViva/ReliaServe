# Chatbot local testing

The local mock uses only Node.js built-ins and deterministic responses. It serves the existing HTML site and handles `/api/chat` on `127.0.0.1`; it does not call Gemini, read `.env`, or change the production API route.

## Start the mock

From the repository root:

```powershell
npm run chatbot:mock
```

Open <http://127.0.0.1:4173/> and open **Ask ReliaServe**. Select a service option and answer the prompts one at a time. Stop the local server with `Ctrl+C`.

To simulate an unavailable API without credentials:

```powershell
npm run chatbot:mock -- --unavailable
```

The default port is `4173`. If it is already in use, select another local port:

```powershell
$env:CHATBOT_MOCK_PORT = "4174"
npm run chatbot:mock
```

The mock binds to loopback only. Its static file handler serves site pages and assets, not `.env`, `api/`, `node_modules/`, or test files. The production widget continues to call `/api/chat`; mock behavior exists only in this local server.

## Test scenarios

Run the automated scenarios with:

```powershell
npm test
```

The tests cover all six enquiry categories, website discovery for an aluminium doors and windows manufacturer, urgent incident triage, managed IT employee/device/environment/challenge discovery, cybersecurity and backup discovery, signed conversation history, natural consent replies and withdrawal, contact redaction, generated-summary validation and duplicate prevention, request timeouts, production and Preview origin allowlisting, localhost preflight, unauthorized origins, rate limiting, and unavailable API responses. They also compare package prices in the AI prompt with `web-services.html` and verify that `price.html` is only a redirect.

Also verify these UI scenarios in the local page:

1. Select **New conversation** after sending a message. The history, consent state and summary clear, the welcome message and quick options return, and the next request contains no earlier user messages.
2. Click a quick enquiry option twice rapidly. Only one request should be sent.
3. Use `--unavailable`, submit an enquiry, and confirm a readable error appears and the draft can be retried.
4. Confirm the summary and contact consent buttons appear separately; typed natural replies should work as well. Contact details should be requested only after the second permission.
5. Enter an email address before granting contact permission and confirm the widget asks you to remove it. After granting permission, verify the summary is reviewable and WhatsApp opens only when its link is selected.
6. Withdraw consent and confirm the conversation and enquiry summary are cleared. No WhatsApp message should be sent automatically.
7. Test at a narrow mobile viewport and with keyboard navigation; quick options, consent buttons, **New conversation**, close and send controls should remain reachable.

## Live integration

The local mock does not start or replace the Vercel function and does not require credentials. The API accepts the two production domains and localhost, plus only the exact HTTPS hostname in Vercel's trusted `VERCEL_URL` metadata when `VERCEL_ENV` is `preview`. It does not allow arbitrary `*.vercel.app` origins. Ensure Vercel system environment variables are available to the Preview function; do not replace this check with a client-supplied Host value or a wildcard CORS origin.

For production/Vercel integration, configure `CHAT_CONSENT_SECRET` as a separate server-only value of at least 32 bytes; generate a new value with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"` and add it through Vercel's environment settings. Do not reuse the Gemini API key as the signing secret. The existing server-side Gemini environment variable remains separate. Never put either value in browser code, source control, or this local mock. Changing the signing secret invalidates active conversation tokens.

The published web-services page still lists a **Priority care option**, but neither it nor the redirected `price.html` publishes an R350/month price. The chatbot therefore does not quote a monthly care-plan amount.
