# Taucho SSO Flow Refactor - Explicit Registration

## Overview
The Taucho SSO flow has been refactored to be **explicit and straightforward** rather than auto-registering users. This provides better control and clarity over the registration process.

## New Flow Diagram

```
┌─────────────────────────────────────────────────────────────┐
│ BEFORE (Auto-registration - problematic)                    │
│                                                             │
│ GET /auth/user/check?email=...                              │
│   ↓                                                          │
│ POST /auth/taucho/exchange                                  │
│   ├─ User exists? → Link account                            │
│   └─ User doesn't exist? → AUTO-CREATE (confusing!)         │
└─────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────┐
│ AFTER (Explicit registration - clear)                       │
│                                                             │
│ GET /auth/user/check?email=...                              │
│   ↓                                                          │
│ ├─ User EXISTS:                                             │
│ │  └─ POST /auth/taucho/exchange → Link & get JWT          │
│ │                                                           │
│ └─ User DOESN'T exist:                                      │
│    └─ POST /auth/user/register → Create & get JWT          │
└─────────────────────────────────────────────────────────────┘
```

## Endpoints

### 1. GET /auth/user/check (unchanged)
**Purpose:** Check if user exists by email
- **Public endpoint** (no auth required)
- **Input:** Query parameter `email`
- **Response:**
  ```json
  {
    "exists": true,
    "email": "user@example.com",
    "user_id": 123
  }
  ```

### 2. POST /auth/user/register (NEW)
**Purpose:** Explicitly register a new user from Taucho assertion
- **Only for users who DON'T exist yet**
- **Public endpoint** (no auth required)
- **Input:** 
  ```json
  {
    "assertion": "<taucho_signed_jwt>"
  }
  ```
- **Response (201 Created):**
  ```json
  {
    "message": "Account registered successfully",
    "token": "eyJhbGc...",
    "user_id": 456,
    "email": "user@example.com"
  }
  ```
- **Error Cases:**
  - `409 Conflict` - User already exists (use `/auth/taucho/exchange` instead)
  - `401 Unauthorized` - Invalid/expired assertion
  - `503 Service Unavailable` - Taucho SSO not configured

### 3. POST /auth/taucho/exchange (modified)
**Purpose:** Link an existing Unicorn account to Taucho SSO
- **Only for users who ALREADY exist**
- **Public endpoint** (no auth required)
- **Input:**
  ```json
  {
    "assertion": "<taucho_signed_jwt>"
  }
  ```
- **Response (200 OK):**
  ```json
  {
    "message": "Taucho account linked successfully",
    "token": "eyJhbGc...",
    "user_id": 123,
    "email": "user@example.com"
  }
  ```
- **Error Cases:**
  - `404 Not Found` - User doesn't exist (use `/auth/user/register` instead)
  - `409 Conflict` - Account linked to different Taucho ID
  - `401 Unauthorized` - Invalid/expired assertion
  - `503 Service Unavailable` - Taucho SSO not configured

## Usage Flows

### Flow A: New User Registration
```
1. Frontend: GET /auth/user/check?email=newuser@example.com
   Response: { "exists": false }

2. Frontend: POST /auth/user/register
   Body: { "assertion": "<signed_jwt>" }
   Response: { "token": "...", "user_id": 456 }

3. Frontend: Use JWT token immediately to access API
```

### Flow B: Existing User Linking
```
1. Frontend: GET /auth/user/check?email=existing@example.com
   Response: { "exists": true, "user_id": 123 }

2. Frontend: POST /auth/taucho/exchange
   Body: { "assertion": "<signed_jwt>" }
   Response: { "token": "...", "user_id": 123 }

3. Frontend: Use JWT token to access API
```

### Flow C: Re-linking (User already linked to same Taucho)
```
1. Frontend: POST /auth/taucho/exchange
   Body: { "assertion": "<signed_jwt>" }
   Response: { "token": "...", "user_id": 123 }
   (Re-links successfully, email may update)
```

## Key Changes

| Aspect | Before | After |
|--------|--------|-------|
| **Registration** | Auto-created in `/exchange` | Explicit `/user/register` |
| **Clarity** | Magic auto-creation | Clear two endpoints |
| **Flow** | Same endpoint for both cases | Separate endpoints |
| **Error Handling** | Returns `created` flag | Separate 201/200 status codes |
| **Consistency** | Implicit | Explicit (RESTful) |

## Benefits

✅ **Explicit over implicit** - No magic auto-registration
✅ **Better error handling** - Clear 404/409 errors for wrong endpoint
✅ **RESTful design** - Separate endpoints for separate operations
✅ **Frontend clarity** - Frontend explicitly handles registration vs linking
✅ **Auditability** - Can track registration and linking separately
✅ **Future-proof** - Easier to add validation/approval steps later

## Implementation Notes

- Both endpoints return JWT tokens (201 for register, 200 for exchange)
- Email is auto-verified for Taucho-registered accounts
- Taucho IDs are stored in `users.taucho_user_id` column
- Assertions are one-time use (recorded in `taucho_sso_assertions` table)
- Password login is disabled for Taucho accounts by default

## Database Changes
No new tables required. Uses existing columns:
- `users.taucho_user_id` - Links to Taucho user ID
- `users.taucho_linked_at` - Timestamp of linking
- `users.email_verified_at` - Email verification status
- `users.password_login_enabled` - Can login with password?

---

**Refactor Date:** September 29, 2026  
**Status:** ✅ Ready for Taucho Integration with explicit registration flow
