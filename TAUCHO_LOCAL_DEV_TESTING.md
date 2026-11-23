# Taucho SSO Local Dev Testing (Clean Approach)

## No Special Logic Required 🎯

Your Taucho dev server (192.168.28.19) uses **the exact same endpoints** as production. Just configure which Taucho server to trust via `.env`.

---

## Setup (One-Time)

### 1. Get Taucho Dev Public Key
Ask Taucho team for their dev environment's public key.

### 2. Update `.env` (on your dev machine: 192.168.28.97)

```bash
# Development - trust local Taucho dev server
TAUCHO_SSO_ISSUER=http://192.168.28.19:8080
TAUCHO_SSO_AUDIENCE=https://api.unicornextermination.info
TAUCHO_SSO_PUBLIC_KEY_BASE64=<your_taucho_dev_public_key_base64>
```

Or if using PEM format:
```bash
TAUCHO_SSO_PUBLIC_KEY="-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----"
```

### 3. Restart Your API

```bash
# Kill current server
npm start
```

---

## Testing Flow (Exactly Same as Production)

Your Taucho dev server calls your API **without any special logic**:

### Test 1: New User Registration

```
Taucho (192.168.28.19) → Generates signed JWT assertion
                       ↓
Your API (192.168.28.97) ← Receives assertion
                       ↓
Calls: POST /auth/user/register
       Body: { "assertion": "..." }
                       ↓
Your API: Verifies signature using Taucho public key ✅
          Creates user account
          Returns JWT token
```

### Test 2: Existing User Linking

```
Taucho (192.168.28.19) → Generates signed JWT assertion
                       ↓
Your API (192.168.28.97) ← Receives assertion
                       ↓
Calls: POST /auth/taucho/exchange
       Body: { "assertion": "..." }
                       ↓
Your API: Verifies signature using Taucho public key ✅
          Links existing account
          Returns JWT token
```

---

## Environment Variables Explained

| Variable | Dev | Production |
|----------|-----|-----------|
| `TAUCHO_SSO_ISSUER` | `http://192.168.28.19:8080` | `https://api.taucho.org` |
| `TAUCHO_SSO_AUDIENCE` | `https://api.unicornextermination.info` | `https://api.unicornextermination.info` |
| `TAUCHO_SSO_PUBLIC_KEY_BASE64` | Taucho dev key | Taucho production key |

**Note:** IP address changes after reboot? Just update `.env` - no code changes!

---

## Example: Taucho Dev Server Testing Flow

Taucho dev (192.168.28.19) can use this pseudocode:

```javascript
// Taucho Dev Server Code (no special logic needed)

// 1. User clicks "Sign in with Unicorn"
const assertion = createSignedJWT({
  sub: 'taucho_user_12345',
  email: 'user@example.com',
  jti: generateRandomId(),
  iat: Math.floor(Date.now() / 1000),
  exp: Math.floor(Date.now() / 1000) + 300,
  iss: 'http://192.168.28.19:8080',  // Your Taucho dev issuer
  aud: 'https://api.unicornextermination.info'  // Target audience
});

// 2. Send to Unicorn API
const response = await fetch('http://192.168.28.97:8081/auth/user/register', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ assertion })
});

// 3. Get JWT token
const { token } = await response.json();
```

---

## Benefits of This Approach

✅ **No special endpoints** - use real endpoints  
✅ **No special logic** - Taucho dev code is identical to production  
✅ **Just config changes** - update `.env` for different environments  
✅ **IP changes handled** - just edit `.env`, no code redeploy  
✅ **True integration testing** - tests actual signing/verification flow  

---

## Troubleshooting

### Error: "Taucho SSO public key is not configured"
- Check `.env` has `TAUCHO_SSO_PUBLIC_KEY_BASE64` or `TAUCHO_SSO_PUBLIC_KEY`
- Restart API server after changing `.env`

### Error: "Invalid or expired Taucho SSO assertion"
- Assertion may have wrong issuer (`iss` claim)
- Make sure `TAUCHO_SSO_ISSUER` matches what Taucho dev server sets in `iss`
- Check system clocks are synchronized (within 5 seconds)

### Error: "audience mismatch"
- Your assertion's `aud` claim must match `TAUCHO_SSO_AUDIENCE`
- Both should be: `https://api.unicornextermination.info`

---

## Production Deployment

When deploying to production:

1. **Get Taucho production public key**
2. **Update Cloud Build variables** or `.env`:
   ```bash
   TAUCHO_SSO_ISSUER=https://api.taucho.org
   TAUCHO_SSO_AUDIENCE=https://api.unicornextermination.info
   TAUCHO_SSO_PUBLIC_KEY_BASE64=<production_key>
   ```
3. **No code changes needed** - endpoints stay the same

---

## Summary

- ✅ Delete mock endpoint logic - **DONE**
- ✅ Configure Taucho dev server in `.env` - **DONE**
- ✅ Taucho calls same endpoints as production - **YES**
- ✅ No special dev-only code needed - **YES**
- ✅ IP changes just need `.env` update - **YES**

**Status:** Ready for clean local dev testing! 🚀
