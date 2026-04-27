# Plan: Keycloak Authentication Integration for AM100

## Overview

Integrate Keycloak OAuth2/OIDC authentication to replace Supabase Auth while maintaining Supabase for all database operations. This is a production-ready implementation with proper security, token management, and error handling.

## User Requirements

- **Existing Setup**: Already have Keycloak server with URL, realm, client ID, and credentials
- **Database Strategy**: Keep Supabase for all data (user_profiles, devices, sensors, etc.)
- **Role Management**: Keep roles in database (user_profiles.role), Keycloak only handles authentication
- **Implementation Level**: Production-ready with OAuth2/OIDC, PKCE, token refresh, proper session management

## Architecture

```
AM100 React App
├── Keycloak (Authentication)
│   ├── OAuth2/OIDC flow with PKCE
│   ├── Token management (access, refresh, ID tokens)
│   └── Session management
└── Supabase (Database Only)
    ├── user_profiles (with roles)
    ├── device_management
    └── All sensor/relay data
```

## Implementation Phases

### Phase 1: Setup & Configuration

#### Install Dependencies
```bash
npm install keycloak-js
npm install @types/keycloak-js --save-dev
npm install js-pkce
```

#### Environment Variables

**Create `.env`:**
```env
VITE_KEYCLOAK_URL=https://your-keycloak-server.com
VITE_KEYCLOAK_REALM=your-realm-name
VITE_KEYCLOAK_CLIENT_ID=am100-client
VITE_KEYCLOAK_REDIRECT_URI=http://localhost:5173/

VITE_SUPABASE_URL=https://qkqeysggrqhxizkdmbhx.supabase.co
VITE_SUPABASE_ANON_KEY=<existing-key>
```

**Create `.env.production`:**
```env
VITE_KEYCLOAK_URL=https://your-keycloak-server.com
VITE_KEYCLOAK_REALM=your-realm-name
VITE_KEYCLOAK_CLIENT_ID=am100-client
VITE_KEYCLOAK_REDIRECT_URI=https://iot.redtone.com/am100/

VITE_SUPABASE_URL=https://qkqeysggrqhxizkdmbhx.supabase.co
VITE_SUPABASE_ANON_KEY=<existing-key>
```

### Phase 2: Create Core Keycloak Files

#### File Structure
```
src/
├── lib/
│   ├── keycloak/
│   │   ├── keycloakClient.ts      # Initialization
│   │   ├── keycloakAuth.ts        # Auth operations
│   │   ├── tokenManager.ts        # Token storage/refresh
│   │   └── types.ts               # TypeScript types
│   └── auth/
│       └── profileSync.ts         # Sync Keycloak → Database
├── contexts/
│   └── KeycloakAuthContext.tsx    # Auth provider
└── hooks/
    └── useAuth.ts                 # Auth hook (exported from context)
```

#### Key Implementation Files

**1. keycloakClient.ts** - Keycloak initialization with PKCE
- Singleton pattern
- PKCE (S256) for security
- check-sso mode for SSO
- No iframe for mobile/PWA compatibility

**2. tokenManager.ts** - Secure token management
- Access tokens in memory only (never localStorage)
- Refresh tokens in sessionStorage (fallback)
- Automatic token refresh 60s before expiry
- Complete token clearing on logout

**3. keycloakAuth.ts** - Auth operations
- `login()` - Redirect to Keycloak login
- `logout()` - Clear tokens + Keycloak logout
- `getCurrentUser()` - Extract user from token
- `isAuthenticated()` - Check auth status
- `handlePostLogin()` - Sync user to database

**4. profileSync.ts** - Database synchronization
- Sync Keycloak user to user_profiles table
- Create profile if doesn't exist (default role: 'user')
- Update profile on subsequent logins
- Uses Keycloak user ID as primary key

**5. KeycloakAuthContext.tsx** - Auth state provider
- Initializes Keycloak on app load
- Manages auth state (user, loading, error)
- Provides logout function
- Handles token refresh automatically

### Phase 3: Update Existing Files

#### Critical File Changes

**App.tsx** (lines 26-165)
- Remove `useState<session>` and Supabase auth listeners
- Wrap app with `<KeycloakAuthProvider>`
- Replace `session` checks with `isAuthenticated`
- Keep device check logic unchanged

**Login.tsx** (lines 16-49)
- Replace `supabase.auth.signInWithPassword()` with `login()` from Keycloak
- Redirect to Keycloak login page (email/password fields optional/removed)

**Profile.tsx**
- Line 44: Replace `supabase.auth.getUser()` with `useAuth()` hook
- Line 554: Replace `supabase.auth.signOut()` with `logout()` from context
- Lines 518-551: Remove/modify password reset (delegate to Keycloak)

**DashboardHeader.tsx** (line 93-109)
- Replace `supabase.auth.signOut()` with `logout()` from `useAuth()`

**lib/supabase.ts** (lines 986-1082)
- `getCurrentUserProfile()`: Replace `supabase.auth.getUser()` with `getCurrentUser()` from Keycloak
- Use Keycloak user ID to query user_profiles table
- Keep all other database operations unchanged

**Signup.tsx** (lines 42-208)
- Option A: Redirect to Keycloak registration page
- Option B: Disable signup (admin-only user creation)

**ForgotPassword.tsx & ResetPassword.tsx**
- Option A: Remove pages (Keycloak handles password reset)
- Option B: Redirect to Keycloak account management

### Phase 4: Authentication Flow

#### Login Flow
1. User clicks "Login"
2. Redirect to Keycloak login page
3. User authenticates in Keycloak
4. Redirect back to app with authorization code
5. Keycloak exchanges code for tokens (PKCE verified)
6. Store tokens in memory/sessionStorage
7. Extract user info from ID token
8. Sync user to user_profiles table
9. Redirect to dashboard

#### Session Check Flow
1. App loads
2. Keycloak init with `check-sso`
3. If tokens exist and valid → authenticated
4. Load user profile from database (using Keycloak user ID)
5. Check device registration
6. Allow access to protected routes

#### Token Refresh Flow
1. Access token nearing expiry (60s threshold)
2. TokenManager automatically calls Keycloak refresh
3. Keycloak validates refresh token
4. Issues new access token
5. Update token in memory
6. Schedule next refresh

#### Logout Flow
1. User clicks logout
2. Clear tokens from memory/sessionStorage
3. Call Keycloak logout endpoint
4. Keycloak invalidates server-side session
5. Redirect to login page

### Phase 5: Security Features

#### PKCE Implementation
- Code Challenge Method: S256
- Generated on each login
- Prevents authorization code interception
- Required for public clients (SPAs)

#### Token Storage Security
- **Access Token**: Memory only (React state)
- **ID Token**: Memory only
- **Refresh Token**: sessionStorage (or HttpOnly cookie if backend available)
- Never use localStorage for tokens

#### Session Security
- Automatic token refresh before expiry
- Complete token invalidation on logout
- CSRF protection via OAuth state parameter
- Secure redirect validation

### Phase 6: Database Integration

#### User Profile Sync
On every login:
1. Extract user from Keycloak token (id, email, name)
2. Check if user_profiles exists (by Keycloak user_id)
3. If exists: Update email/name
4. If not: Create profile with default role 'user'
5. Keep existing device assignments and role

#### Role Management
- Roles stored in user_profiles.role (not Keycloak)
- Admin can update roles in Admin panel
- getCurrentUserProfile() fetches role from database
- Admin access check: `profile.role === 'admin'`

#### Database Operations
- All Supabase queries unchanged
- Replace `auth.uid()` with Keycloak user ID
- If using RLS: Disable or use service role key
- User ID in WHERE clauses: `eq('user_id', keycloakUserId)`

### Phase 7: Route Protection

#### Protected Routes Pattern
```typescript
{isAuthenticated ? (
  hasDevice ? <Dashboard /> : <Navigate to="/device-registration" />
) : (
  <Navigate to="/login" />
)}
```

#### Public Routes
- `/login` - Redirect to dashboard if authenticated
- `/signup` - Redirect to Keycloak registration

#### Protected Routes
- `/dashboard` - Requires auth + device
- `/profile` - Requires auth
- `/admin` - Requires auth + admin role
- `/schedule` - Requires auth
- `/device-registration` - Requires auth (no device needed)

### Phase 8: Error Handling

#### Token Expiry
- Automatic refresh before expiry
- If refresh fails → logout user
- Show "Session expired" message

#### Network Errors
- Catch Keycloak connection errors
- Show user-friendly message
- Retry logic with backoff

#### Invalid Tokens
- Keycloak validates token signatures
- If invalid → clear session and redirect to login

#### Keycloak Unavailable
- Show maintenance page
- Graceful degradation (read-only mode)
- Retry connection periodically

### Phase 9: Testing Strategy

#### Local Testing Checklist
- [ ] Login redirects to Keycloak
- [ ] After login, redirected back to app
- [ ] User profile synced to database
- [ ] Session persists on page refresh
- [ ] Token refresh works automatically
- [ ] Logout clears session
- [ ] Protected routes work correctly
- [ ] Admin access control works
- [ ] Database operations work

#### Edge Cases to Test
- [ ] Token expiry during use
- [ ] Concurrent browser tabs
- [ ] Network errors during auth
- [ ] Keycloak server unavailable
- [ ] Invalid/corrupted tokens
- [ ] Session timeout

### Phase 10: Migration Strategy

#### For Existing Users

**Option A: Email-based matching**
1. User logs in with Keycloak
2. Extract email from token
3. Find user_profiles by email
4. Update user_id to Keycloak ID
5. User authenticated with existing profile/devices

**Option B: Pre-migration**
1. Export users from Supabase Auth
2. Create users in Keycloak via Admin API
3. Map Supabase user_id → Keycloak user_id
4. Update user_profiles.user_id
5. Users login with Keycloak (may need password reset)

**Rollback Plan**
- Keep Supabase Auth code in separate branch
- If Keycloak fails, revert to previous commit
- Database unchanged (only user_id mapping affected)

## Files to Create

| File | Purpose |
|------|---------|
| `src/lib/keycloak/keycloakClient.ts` | Keycloak initialization |
| `src/lib/keycloak/keycloakAuth.ts` | Auth operations |
| `src/lib/keycloak/tokenManager.ts` | Token management |
| `src/lib/keycloak/types.ts` | TypeScript types |
| `src/lib/auth/profileSync.ts` | User sync to database |
| `src/contexts/KeycloakAuthContext.tsx` | Auth context provider |
| `.env` | Local env variables |
| `.env.production` | Production env variables |

## Files to Modify

| File | Changes |
|------|---------|
| `src/App.tsx` | Replace Supabase auth with Keycloak context |
| `src/pages/Login.tsx` | Replace signInWithPassword with Keycloak login |
| `src/pages/Profile.tsx` | Update auth calls to use Keycloak |
| `src/components/DashboardHeader.tsx` | Replace signOut with Keycloak logout |
| `src/lib/supabase.ts` | Update getCurrentUserProfile to use Keycloak |
| `package.json` | Add keycloak-js dependency |

## Files to Remove (Optional)

| File | Reason |
|------|--------|
| `src/pages/ForgotPassword.tsx` | Keycloak handles password reset |
| `src/pages/ResetPassword.tsx` | Keycloak handles password reset |
| `src/pages/Signup.tsx` | Optional - redirect to Keycloak registration |

## Potential Challenges

### 1. Supabase RLS Policies
**Issue**: RLS may rely on `auth.uid()` which won't work with Keycloak

**Solution**:
- Disable RLS and use application-level auth
- OR use Supabase service role key
- Add `WHERE user_id = keycloakUserId` in queries

### 2. Admin User Creation
**Issue**: No direct way to create Keycloak users from frontend

**Solution**:
- Short-term: Admins create users in Keycloak console
- Long-term: Backend API with Keycloak Admin Client

### 3. Email Verification
**Issue**: Keycloak handles email verification separately

**Solution**:
- Check `email_verified` claim in token
- Display verification status in UI
- Users verify via Keycloak emails

### 4. Password Reset
**Issue**: Custom password reset pages won't work

**Solution**:
- Remove custom pages
- Redirect to Keycloak account management
- OR hide password reset features

### 5. User Migration
**Issue**: Existing Supabase Auth users need Keycloak accounts

**Solution**:
- Use email-based matching on first login
- OR pre-create users in Keycloak
- Update user_id mapping in database

## Implementation Priority

### Phase 1 (Core Auth) - Critical
1. Create keycloakClient.ts
2. Create tokenManager.ts
3. Create KeycloakAuthContext.tsx
4. Update App.tsx
5. Update Login.tsx

### Phase 2 (User Integration) - High Priority
6. Create profileSync.ts
7. Update getCurrentUserProfile in supabase.ts
8. Update Profile.tsx logout
9. Update DashboardHeader.tsx logout

### Phase 3 (Cleanup) - Medium Priority
10. Handle Signup.tsx (redirect or remove)
11. Handle password reset pages
12. Update route protection
13. Test all flows

### Phase 4 (Polish) - Low Priority
14. Error handling improvements
15. Loading states
16. Migration documentation
17. User communication

## Success Criteria

- [ ] Users can login via Keycloak
- [ ] User profiles sync to database correctly
- [ ] Roles stored in database work correctly
- [ ] Admin access control works
- [ ] All protected routes work
- [ ] Session persists on refresh
- [ ] Tokens refresh automatically
- [ ] Logout clears all tokens
- [ ] All database operations work unchanged
- [ ] Device registration flow works
- [ ] No security vulnerabilities

## Next Steps

1. Review Keycloak server configuration (ensure client configured correctly)
2. Install dependencies (keycloak-js)
3. Create environment variable files
4. Implement core Keycloak files (client, tokenManager, context)
5. Update App.tsx to use Keycloak
6. Test basic login/logout flow
7. Implement profile sync
8. Update remaining auth touchpoints
9. Test thoroughly
10. Deploy to production
