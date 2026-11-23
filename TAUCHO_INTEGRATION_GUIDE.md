# Taucho → Unicorn API Integration Guide

## Quick Reference for Taucho Developers

This is what Taucho needs to implement to integrate with Unicorn's SSO endpoints.

---

## Prerequisites

1. Generate RSA key pair:
   ```bash
   openssl genrsa -out private_key.pem 2048
   openssl rsa -in private_key.pem -pubout -out public_key.pem
   ```

2. Share `public_key.pem` with Unicorn (they add to their .env)

3. Keep `private_key.pem` secret on your server

---

## Endpoint 1: Check if User Exists

**Before registration/linking, optionally check if user exists:**

```
GET http://192.168.28.97:8081/auth/user/check?email=user@example.com
```

**Response:**
```json
{
  "exists": true,
  "email": "user@example.com",
  "user_id": 456
}
```
or
```json
{
  "exists": false,
  "email": "user@example.com"
}
```

---

## Endpoint 2: Register New User

**If user doesn't exist, create account:**

```
POST http://192.168.28.97:8081/auth/user/register
Content-Type: application/json

{
  "assertion": "<JWT_SIGNED_WITH_YOUR_PRIVATE_KEY>"
}
```

**JWT payload to sign:**
```json
{
  "sub": "taucho_user_12345",
  "email": "newuser@example.com",
  "jti": "random_unique_id",
  "iat": 1696099200,
  "exp": 1696099500,
  "iss": "http://192.168.28.19:8080",
  "aud": "https://api.unicornextermination.info"
}
```

**Sign with:**
- Algorithm: RS256
- Private key: your `private_key.pem`
- Issuer: "http://192.168.28.19:8080" (your server URL)
- Audience: "https://api.unicornextermination.info" (Unicorn API)

**Response (201):**
```json
{
  "message": "Account registered successfully",
  "token": "eyJhbGc...",
  "user_id": 456,
  "email": "newuser@example.com"
}
```

---

## Endpoint 3: Link Existing User

**If user exists, link to Taucho:**

```
POST http://192.168.28.97:8081/auth/taucho/exchange
Content-Type: application/json

{
  "assertion": "<JWT_SIGNED_WITH_YOUR_PRIVATE_KEY>"
}
```

**JWT payload:** (same as Endpoint 2)
```json
{
  "sub": "taucho_user_12345",
  "email": "existing@example.com",
  "jti": "random_unique_id",
  "iat": 1696099200,
  "exp": 1696099500,
  "iss": "http://192.168.28.19:8080",
  "aud": "https://api.unicornextermination.info"
}
```

**Response (200):**
```json
{
  "message": "Taucho account linked successfully",
  "token": "eyJhbGc...",
  "user_id": 123,
  "email": "existing@example.com"
}
```

---

## Code Example (Node.js)

```javascript
const jwt = require('jsonwebtoken');
const fs = require('fs');
const crypto = require('crypto');

const privateKey = fs.readFileSync('private_key.pem', 'utf8');

// 1. Create JWT assertion
const assertion = jwt.sign(
  {
    sub: 'taucho_user_12345',
    email: 'user@example.com',
    jti: crypto.randomBytes(16).toString('hex'),
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 300
  },
  privateKey,
  {
    algorithm: 'RS256',
    issuer: 'http://192.168.28.19:8080',
    audience: 'https://api.unicornextermination.info'
  }
);

// 2. Send to Unicorn
const response = await fetch('http://192.168.28.97:8081/auth/user/register', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ assertion })
});

const result = await response.json();
console.log('Token:', result.token);
```

---

## Important Notes

- JWT expires in 300 seconds (5 minutes) - generate fresh for each request
- `jti` must be unique per request (for replay attack prevention)
- `iss` must match what Unicorn has in their `.env` TAUCHO_SSO_ISSUER
- `aud` must match what Unicorn has in their `.env` TAUCHO_SSO_AUDIENCE
- `sub` is your Taucho user ID (any string)
- `email` is the user's email (lowercase)

---

## Error Responses

| Status | Error | Meaning |
|--------|-------|---------|
| 400 | "assertion is required" | Missing assertion in body |
| 401 | "Invalid or expired Taucho SSO assertion" | JWT signature invalid or expired |
| 409 | "User already exists" or "Account linked to different Taucho" | Email/Taucho ID conflict |
| 503 | "Taucho SSO is not configured" | Unicorn's public key not set |

---

## Testing Locally

Replace `192.168.28.97:8081` with your local server address during dev.

---

**Contact:** chief@unicornextermination.info for questions
