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

The tests cover all six enquiry categories; website goals, existing site, pages/features, launch, brand/content assets, domain, business email, maintenance and optional budget; managed IT size, devices, operating systems, infrastructure, performance/network concerns, support preference and disruption; cybersecurity concerns, incident urgency, endpoint/email protection, updates, access, policies, awareness and backups; backup data, storage, frequency, prior loss, recovery and continuity; and consulting objectives, manual processes, software, integrations, timelines and budget. They also cover advice requests, industry-aware suggestions, catalogue enquiries versus e-commerce, one-question discovery, short/ambiguous replies, relative timelines, conversation memory, skipped questions, direct pricing answers, all lead-readiness categories, package fit and pricing, structured handover with recommendations separated from confirmed requirements, signed history, separate consent and withdrawal, contact redaction, reset behavior, existing security regressions, request timeouts, origin allowlisting, rate limiting and unavailable API responses. Published service claims and package prices are checked against the website pages.

Also verify these UI scenarios in the local page:

1. Select **New conversation** after sending a message. The history, consent state and summary clear, the welcome message and quick options return, and the next request contains no earlier user messages.
2. Click a quick enquiry option twice rapidly. Only one request should be sent.
3. Use `--unavailable`, submit an enquiry, and confirm a readable error appears and the draft can be retried.
4. Ask a direct question about published website pricing before answering discovery; confirm it is answered without forcing another discovery question. Skip an optional question and confirm the assistant continues.
5. During website discovery, ask **“What do you recommend?”** after sharing an industry and objective. Confirm the response uses that context, labels suggestions as unconfirmed, and asks one relevant follow-up rather than treating the request for advice as a requirement.
6. Say that you want to sell online. Confirm the assistant distinguishes a catalogue with quote requests from direct online purchasing, bookings, or lead generation, and does not assign an e-commerce price.
7. Give short answers such as **“No”**, **“in a month”**, or **“N0”**. Confirm a clear no is understood, the relative timeline is summarized approximately, and an ambiguous typo is clarified.
8. Confirm the summary and contact consent buttons appear separately; typed natural replies should work as well. Contact details should be requested only after the second permission.
9. Enter an email address before granting contact permission and confirm the widget asks you to remove it. After granting permission, verify the summary is reviewable and WhatsApp opens only when its link is selected.
10. Withdraw consent and confirm the conversation and enquiry summary are cleared. No WhatsApp message should be sent automatically.
11. Test at a narrow mobile viewport and with keyboard navigation; quick options, consent buttons, **New conversation**, close and send controls should remain reachable.

The raw conversation history remains capped at 24 messages. A small, schema-validated discovery snapshot (selected service, bounded business facts, and recommendation IDs) is carried in the existing signed conversation token so verified facts survive when older transcript turns roll out. It is not stored in a database or CRM, and reset or consent withdrawal clears it. The token is HMAC-signed for integrity, not encrypted; its bounded business facts are readable in browser storage and travel with requests until the existing two-hour expiry. It excludes contact details and credentials. Tests cover token expiry, tampering, size limits, and summaries after transcript rollover.

## Live integration

The local mock does not start or replace the Vercel function and does not require credentials. The API accepts the two production domains and localhost, plus only the exact HTTPS hostname in Vercel's trusted `VERCEL_URL` metadata when `VERCEL_ENV` is `preview`. It does not allow arbitrary `*.vercel.app` origins. Ensure Vercel system environment variables are available to the Preview function; do not replace this check with a client-supplied Host value or a wildcard CORS origin.

For production/Vercel integration, configure `CHAT_CONSENT_SECRET` as a separate server-only value of at least 32 bytes; generate a new value with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"` and add it through Vercel's environment settings. Do not reuse the Gemini API key as the signing secret. The existing server-side Gemini environment variable remains separate. Never put either value in browser code, source control, or this local mock. Changing the signing secret invalidates active conversation tokens.

The published web-services page still lists a **Priority care option**, but neither it nor the redirected `price.html` publishes an R350/month price. The chatbot therefore does not quote a monthly care-plan amount.
