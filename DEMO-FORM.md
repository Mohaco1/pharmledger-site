---
published: false   # developer notes: keeps this file off the public site
---

# Private demo form: configuration

The form at `#demo-form` in `index.html` is a static page with no back end of its own. It sends nothing until the owner
sets **one** value on the `<form>` tag. Nothing secret lives in the page.

## The one missing value

| Attribute | What to put there |
|---|---|
| `data-endpoint` | **Preferred.** An `https://` URL that accepts a JSON `POST` from `https://pharmledger.com.au` (CORS) and answers `2xx` only once the request has been stored or delivered. |
| `data-mailto` | Fallback only: an inbox address. The visitor's own email app opens with the request written out, and the page tells them it is **not sent until they press Send**. |

Both are empty today, so the form says "Demo requests aren't connected yet, so nothing was sent" and keeps what was typed.
While both are empty, a note under the button (`#demo-config-note`) also says so before anyone types; it hides itself once
either value is set.
If both are set, `data-endpoint` wins. No address or service has been chosen on the owner's behalf.

## What the endpoint receives

```json
{ "name": "Sam Example", "email": "sam@example.com", "topic": "Show me the S8 stocktake",
  "page": "pharmledger.com.au", "requestId": "3b0c…", "sentAt": "2026-12-12T09:00:00.000Z" }
```

- `requestId` stays the same when a visitor retries the same words after a failure, so the receiver can drop duplicates.
- Headers: `Content-Type: application/json`, `Accept: application/json`. No cookies (`credentials: 'omit'`), no referrer.
- Answers the page understands: `2xx` = received (the only answer that shows "Thanks"); `400–499` = "wasn't accepted";
  `429` = "too many requests"; anything else, a network error or a 15-second timeout = "didn't send", with the words kept.
- The receiver should still validate and length-limit every field, rate-limit by IP, and treat `topic` as untrusted text.
  The page already limits name 100, email 254 and topic 1000 characters, rejects whitespace-only names and malformed
  emails, ignores a double tap while sending, and drops submissions that fill the hidden spam-trap field.

## Testing

`npm run qa` exercises the form against mocked endpoints only (Playwright `page.route`; nothing leaves the machine):
unconfigured, validation, success after `202`, `500`/`400`/`429`, retry, network failure, offline, the spam trap,
markup in a name, and the mailto wording. Real delivery has **not** been tested; that needs the owner's endpoint and an
authorised end-to-end test before anyone calls it verified.
