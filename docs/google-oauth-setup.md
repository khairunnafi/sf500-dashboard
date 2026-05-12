# google oauth setup

## overview

Google sign-in was added to both the login and signup pages using Supabase's built-in OAuth support. Users can sign in or create an account with their Google account — no email verification step required.

---

## pre-conditions (one-time, already done)

### 1. google cloud console

- Project: **SF500-RIOT**
- Go to **Google Auth Platform** → **Get started** to configure the OAuth consent screen
  - App name: `REDtone IOT`
  - Audience: External
- Go to **Clients** → **Create Client** → Web application
  - Authorized JavaScript origins: `http://localhost:5173`, `https://<railway-domain>`
  - Authorized redirect URIs: `https://<supabase-project-ref>.supabase.co/auth/v1/callback`

### 2. supabase

- **Authentication** → **Providers** → **Google** → Enable, paste Client ID + Secret
- **Authentication** → **URL Configuration** → add to Redirect URLs allowlist:
  - `http://localhost:5173/`
  - `https://<railway-domain>/sf500/`

> The Supabase callback URL is always shown inside the Google provider settings even before enabling — copy it from there to use in Google Cloud.

---

## files changed

| file | what changed |
|---|---|
| `src/components/GoogleSignInButton.tsx` | new reusable button — calls `signInWithOAuth`, handles loading state |
| `src/pages/Login.tsx` | added divider + `<GoogleSignInButton />` below "Sign in" |
| `src/pages/Signup.tsx` | added divider + `<GoogleSignInButton />` below "Register" |
| `src/App.tsx` | fixed PKCE email-verify detection to not intercept Google OAuth callbacks |

---

## how the flow works

1. User clicks "Continue with Google"
2. Browser redirects to Google consent screen
3. User approves → Google sends code to Supabase callback URL
4. Supabase exchanges code for tokens, creates `auth.users` entry, redirects to app root
5. `App.tsx` `onAuthStateChange` fires with `SIGNED_IN`
6. `checkUserDevice()` runs → routes to `/device-registration` (no device) or `/dashboard` (has device)
7. `getCurrentUserProfile()` auto-creates the `user_profiles` row using `user_metadata.full_name` and `email` from Google — no separate handling needed

---

## key technical notes

### redirect_to url
Computed once at module level in `GoogleSignInButton.tsx`:
```ts
const REDIRECT_TO = import.meta.env.PROD
  ? `${window.location.origin}/sf500/`
  : `${window.location.origin}/`;
```
Must match an entry in Supabase's Redirect URLs allowlist exactly.

### oauth callback vs email verification (app.tsx guard)
Supabase PKCE email verification uses `?code=` in the URL. Google OAuth also uses `?code=` — but always pairs it with `?state=`. The guard was updated to distinguish them:
```ts
const isEmailVerifyLoad = initSearch.has('code') && !initSearch.has('state') && ...
```
Without this fix, a Google sign-in would have been mistakenly intercepted and redirected to `/login?verified=true`.

### user_profiles creation for google users
The existing `getCurrentUserProfile()` in `supabase.ts` already handles missing profiles — it inserts a default row using `user.user_metadata.full_name` and `user.email` if no profile exists. No DB trigger or extra client code was needed.

### google button is not shown on "check your inbox" screen
The `emailSent` state in `Signup.tsx` renders a completely separate screen. The Google button only appears on the main signup form — Google users never reach the email confirmation step.

### publishing the google oauth app
While the Google Cloud app is in **Testing** mode, only accounts added as test users can sign in. To open it to all users: Google Cloud → **Google Auth Platform** → **Audience** → **Publish App**.

---

## login flow summary (full picture)

```
cold load
  └─ supabase.auth.getSession()
       ├─ no session → /login
       └─ session → checkUserDevice()
                      ├─ no device, no skip → /device-registration
                      └─ has device → /dashboard

/login
  ├─ email + password → signInWithPassword() → /dashboard
  ├─ "Continue with Google" → signInWithOAuth() → Google → callback → app root → checkUserDevice()
  └─ "Create an account" → /signup

/signup
  ├─ form → signUp() → email confirmation → "check your inbox" screen → /login?verified=true
  └─ "Continue with Google" → same OAuth flow as above

/forgot-password → reset email → /reset-password → new password set
```
