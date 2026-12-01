# Unicorn API changes for Taucho password-based connection

This document describes the Unicorn server change required by Taucho's
`POST /auth/brand/unicorn/connect-sso` endpoint. Taucho asks the user for their
existing Unicorn login ID and password, authenticates them against the Unicorn
API, and stores the returned bearer token against the authenticated Taucho
account. Taucho does not create Unicorn accounts.

## Required change: accept a login identifier

Extend the existing endpoint:

```http
POST /auth/login
Content-Type: application/json
```

The endpoint must accept `identifier` as either the account email or username.
Continue accepting `email` for existing clients. If both are present, require
them to match; otherwise return `400`.

```json
{
  "identifier": "user@example.com",
  "email": "user@example.com",
  "password": "unicorn-password"
}
```

Taucho sends `identifier` and `email` with the same value for compatibility
during rollout. A username may be supplied in both fields as well; the updated
server must authenticate it as a username rather than treating it as an email.
Existing clients that send only `email` must continue to work.

### Successful login

Return `200` with the existing response shape:

```json
{
  "message": "Login successful",
  "token": "eyJ...",
  "user_id": 123,
  "email": "user@example.com"
}
```

`user_id` must be the stable Unicorn account ID, not the supplied login string
or email. Taucho stores this ID as link metadata and stores `token` as the
credential used for subsequent Unicorn API calls. Keep the existing token
validity and bearer-token behavior, including `Authorization: Bearer <token>`.
The current token lifetime is seven days and no refresh token is returned, so
the user must reconnect in Taucho after token expiry unless Unicorn adds a
separate refresh-token mechanism.

### Failed login

Return `401` with a generic error for every unknown identifier or incorrect
password. Do not create an account, change an account, or reveal whether an
identifier exists.

```json
{
  "error": "Invalid email or password"
}
```

Missing fields or conflicting `identifier` and `email` values should return
`400`. The API should rate-limit repeated failed logins and must not log request
bodies, passwords, or authorization tokens.

## Account and SSO behavior

- This endpoint only authenticates existing Unicorn accounts. Account
  registration remains a separate, explicit Unicorn-site flow.
- Accounts previously created through Taucho SSO with password login disabled
  cannot connect with this flow until the user sets or resets a Unicorn
  password through an explicit Unicorn account-recovery/password flow.
- This change does not require changing `/auth/taucho/exchange`. Keep that
  endpoint available while any clients still use assertion-based SSO; retiring
  it is a separate compatibility decision.
- No Taucho user ID or Taucho assertion is sent to `/auth/login`. Taucho owns
  the association between its signed-in user and the returned Unicorn account.

## End-to-end connection contract

The browser sends the login ID and password only to Taucho:

```http
POST /auth/brand/unicorn/connect-sso
Content-Type: application/json
Cookie: <valid Taucho session>
```

```json
{
  "user_id": "user@example.com",
  "password": "unicorn-password"
}
```

Taucho calls Unicorn's `/auth/login` server-to-server over HTTPS, stores the
returned token and stable account ID, and responds with:

```json
{
  "success": true,
  "brand_id": "unicorn",
  "status": "connected",
  "message": "Unicorn account connected"
}
```

Taucho never persists or returns the submitted password. Invalid Unicorn
credentials produce `422`; an unavailable or incompatible Unicorn API produces
`503`. The Taucho account is identified by its signed session cookie; a
client-supplied `X-User-ID` is not trusted.
