# Taucho SSO Local Testing Guide

## For Local Development Testing Only

Since you can't easily get a real Taucho assertion locally, use the **mock assertion endpoint** for testing.

### ⚠️ Important
- Mock endpoint is **ONLY available in development** (when `NODE_ENV !== 'production'`)
- In production, real Taucho assertions are required
- Mock assertions use your JWT_SECRET (not real Taucho key)

---

## Testing Flow

### Step 1: Generate Mock Assertion

```bash
curl -X POST http://localhost:8081/auth/taucho/mock-assertion \
  -H "Content-Type: application/json" \
  -d '{
    "email": "testuser@example.com",
    "taucho_user_id": "taucho_user_12345"
  }'
```

**Response:**
```json
{
  "message": "Mock assertion generated (DEV ONLY)",
  "assertion": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "expires_in": 300
}
```

### Step 2: Test User Registration (New User)

```bash
curl -X POST http://localhost:8081/auth/user/register \
  -H "Content-Type: application/json" \
  -d '{
    "assertion": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
  }'
```

**Response (201 Created):**
```json
{
  "message": "Account registered successfully",
  "token": "eyJhbGc...",
  "user_id": 456,
  "email": "testuser@example.com"
}
```

### Step 3: Test User Linking (Existing User)

First, register with traditional signup to create a user:
```bash
curl -X POST http://localhost:8081/auth/signup \
  -H "Content-Type: application/json" \
  -d '{
    "email": "existing@example.com",
    "password": "password123"
  }'
```

Then get a mock assertion for the same email:
```bash
curl -X POST http://localhost:8081/auth/taucho/mock-assertion \
  -H "Content-Type: application/json" \
  -d '{
    "email": "existing@example.com",
    "taucho_user_id": "taucho_user_99999"
  }'
```

Finally, link the account:
```bash
curl -X POST http://localhost:8081/auth/taucho/exchange \
  -H "Content-Type: application/json" \
  -d '{
    "assertion": "eyJhbGc..."
  }'
```

**Response (200 OK):**
```json
{
  "message": "Taucho account linked successfully",
  "token": "eyJhbGc...",
  "user_id": 123,
  "email": "existing@example.com"
}
```

---

## Test Scenarios

### Scenario A: Brand New User
```
1. GET /auth/user/check?email=newuser@example.com → exists: false
2. POST /auth/taucho/mock-assertion → get assertion
3. POST /auth/user/register → auto-creates account, returns JWT ✅
```

### Scenario B: Existing Password User Linking Taucho
```
1. POST /auth/signup → creates user
2. POST /auth/taucho/mock-assertion → get assertion for same email
3. POST /auth/taucho/exchange → links account, returns JWT ✅
```

### Scenario C: Re-linking (Already Linked)
```
1. POST /auth/taucho/mock-assertion → get assertion for same taucho_user_id
2. POST /auth/taucho/exchange → already linked, returns JWT ✅
```

### Scenario D: Email Conflict
```
1. User A linked to taucho_user_111
2. Try POST /auth/taucho/exchange with taucho_user_222 same email
3. Returns 409 error (account linked to different Taucho user) ✅
```

---

## Real Taucho Integration (Production)

When switching to real Taucho.org:

1. **Configure Taucho Public Key** in `.env`:
   ```bash
   TAUCHO_SSO_PUBLIC_KEY="-----BEGIN PUBLIC KEY-----\n..."
   # or
   TAUCHO_SSO_PUBLIC_KEY_BASE64="MIIBIjANBgkqhkiG..."
   ```

2. **Get Real Assertions from Taucho.org:**
   - User signs in at Taucho.org
   - Frontend receives signed assertion
   - Frontend sends to your API

3. **Remove Mock Endpoint:**
   - Mock endpoint automatically disabled in production (`NODE_ENV=production`)
   - No code changes needed

---

## Environment Variables

### Development (.env)
```bash
NODE_ENV=development  # Enables mock endpoint
TAUCHO_SSO_ISSUER=https://api.taucho.org
TAUCHO_SSO_AUDIENCE=https://api.unicornextermination.info
# No TAUCHO_SSO_PUBLIC_KEY needed for mock testing
```

### Production
```bash
NODE_ENV=production   # Disables mock endpoint
TAUCHO_SSO_ISSUER=https://api.taucho.org
TAUCHO_SSO_AUDIENCE=https://api.unicornextermination.info
TAUCHO_SSO_PUBLIC_KEY="-----BEGIN PUBLIC KEY-----\n..."  # REQUIRED!
```

---

## Troubleshooting

### Error: "Mock assertion endpoint not available"
- Make sure `NODE_ENV !== 'production'` (mock is dev-only)
- Check your environment: `echo $NODE_ENV`

### Error: "Taucho SSO public key is not configured"
- In dev: This shouldn't happen (mock doesn't need key)
- In production: Add `TAUCHO_SSO_PUBLIC_KEY` to `.env`

### Error: "Invalid or expired Taucho SSO assertion"
- Mock assertion expires in 300 seconds (5 minutes)
- Generate a fresh one with `/auth/taucho/mock-assertion`
- Check system clock is correct

### Error: "assertion is required"
- You're not sending `assertion` field in request body
- Use mock endpoint first: `/auth/taucho/mock-assertion`
- Copy the returned assertion into the request

---

## Quick Test Command

One-liner to test the full flow locally:

```bash
#!/bin/bash
# Get assertion
ASSERTION=$(curl -s -X POST http://localhost:8081/auth/taucho/mock-assertion \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","taucho_user_id":"taucho_test_123"}' | jq -r '.assertion')

# Register new user
echo "Response:"
curl -s -X POST http://localhost:8081/auth/user/register \
  -H "Content-Type: application/json" \
  -d "{\"assertion\":\"$ASSERTION\"}" | jq
```

---

**Last Updated:** September 29, 2026  
**Status:** Ready for local Taucho SSO testing
