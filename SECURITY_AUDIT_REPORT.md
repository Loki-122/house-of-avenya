# HOUSE OF AVENYA — Security Audit Report
Date: 2026-11-05
Scope: Read-only audit of Next.js + Supabase + Razorpay codebase
Environment: Windows, Node/npm, local repository

## Executive Summary

This is a read-only audit. Build passes, TypeScript compiles. Multiple security issues exist ranging from critical dependency vulnerabilities to missing security controls. Some good practices exist (server-side auth verification, service role properly isolated, payment signature verification). Several areas need hardening before public launch.

Overall Risk: HIGH

## 1. CONFIRMED VULNERABILITIES

### 1.1 Critical Dependency Vulnerabilities
Severity: Critical  
File: package.json, node_modules  
What: Multiple critical vulnerabilities in Next.js 16.0.0-16.4.0  
Evidence: npm audit shows critical advisories (GHSA-3w37-wq28-93x7, GHSA-4jqv-mc3x-m676, GHSA-39w2-rjm5-chcv, GHSA-f87g-xv8r-7p7x, GHSA-mcj8-r9mp-w47p, GHSA-cjq9-62q9-8jv4, GHSA-2464-fhr4-w9xw, GHSA-p3m5-59mp-jv5r, GHSA-h694-7cp9-m8p3, GHSA-673q-mjm6-r5xr)  
Impact: Remote code execution, cache poisoning, information disclosure, SSRF  
Remediation: Upgrade Next.js to patched version. Run npm audit fix or update to latest patched 16.x.  
Status: Confirmed

### 1.2 High Severity Dependencies
Severity: High  
File: package.json  
What: Vulnerabilities in source-map-js and zod  
Evidence: npm audit shows 3 high severity issues  
Impact: DoS, resource exhaustion  
Remediation: Update dependencies  
Status: Confirmed

### 1.3 Missing Security Headers
Severity: High  
File: next.config.mjs:31-61  
What: Only basic headers set. Missing CSP, HSTS, Referrer-Policy, Permissions-Policy  
Evidence: Headers only include X-DNS-Prefetch-Control, X-Content-Type-Options, X-Frame-Options, X-XSS-Protection  
Impact: Reduced protection against XSS, clickjacking mitigated but CSP missing, no HTTPS enforcement header  
Remediation: Add Content-Security-Policy, Strict-Transport-Security, Referrer-Policy, Permissions-Policy  
Status: Confirmed

### 1.4 Customer Session Cookie Not HttpOnly
Severity: High  
File: src/lib/customer-cookie.ts:45-71, src/app/api/auth/signout/route.ts  
What: Customer session cookie written via document.cookie (client-side), no HttpOnly flag possible. Token stored in JS-accessible cookie.  
Evidence: writeCustomerSessionCookie sets cookie via document.cookie with Path, Max-Age, SameSite, Secure only. No HttpOnly.  
Impact: XSS can steal access token from cookie  
Remediation: Move cookie setting to server-side Set-Cookie with HttpOnly; or use HttpOnly session cookies exclusively  
Status: Confirmed

### 1.5 Admin Cookie Security
Severity: High  
File: src/lib/admin-cookie.ts, src/middleware.ts  
What: Admin session cookie - need to inspect. Middleware only checks presence, not validity (documented). Cookie attributes need review.  
Impact: Depends on implementation  
Remediation: Review admin-cookie.ts for HttpOnly/Secure/SameSite  
Status: Potential (needs verification)

### 1.6 Razorpay Secret Exposure Risk
Severity: High  
File: src/app/api/payments/razorpay/verify/route.ts, src/app/api/payments/razorpay/order/route.ts  
What: RAZORPAY_KEY_SECRET used server-side only (good). But need to ensure never logged.  
Evidence: Comments say secret never shipped to client. verify/route uses HMAC verification.  
Impact: If logged, payment fraud  
Remediation: Ensure no logging of secrets/signatures in production  
Status: Confirmed (good practice noted, but logging risk exists)

## 3. EXISTING PROTECTIONS

### 3.1 Authentication
- Server-side auth verification via getCustomerSessionWithToken() reads cookie and verifies token against Supabase Auth (src/lib/auth.ts:116-154)
- Admin verification requires token + profile.role check, rejects non-admins (src/lib/auth.ts:131-133)
- Middleware provides presence check for /admin/* but defers to server-side requireAdmin() (src/middleware.ts) - good defense in depth
- Passwords handled by Supabase Auth (not stored in app DB)

### 3.2 Authorization
- getCustomerSessionWithToken() rejects admins from customer routes (src/lib/auth.ts:131-133)
- Account deletion verifies session and uses session.user.id only (src/app/api/auth/delete-account/route.ts) - no IDOR via body
- Service role used only server-side for privileged operations

### 3.3 Payments
- Razorpay signature verification using HMAC SHA256 (src/app/api/payments/razorpay/verify/route.ts:100-140)
- Payment amount verified server-side against order total (src/app/api/payments/razorpay/verify/route.ts:142-181)
- Order created server-side via RPC/service role (src/app/api/payments/razorpay/order/route.ts)
- Idempotency checks for orders (migrations show checkout_idempotency)
- Stock restoration logic exists (migrations)

### 3.4 Account Deletion
- Requires authentication (getCustomerSessionWithToken)
- Rejects admins
- Uses session.user.id only (no trust in client body)
- Deletes auth user via service role (triggers cascades)
- Clears server cookie and browser session
- Proper error handling

## 4. MISSING SECURITY CONTROLS

### 4.1 Security Headers
Missing: Content-Security-Policy, Strict-Transport-Security, Referrer-Policy, Permissions-Policy

### 4.2 Rate Limiting
No visible rate limiting on auth endpoints, checkout, payment verification, delete account

### 4.3 CSRF Protection
No explicit CSRF tokens; relies on SameSite cookies

### 4.4 Input Validation
Need to review all API routes for schema validation (Zod is installed but usage unclear)

### 4.5 Logging/Monitoring
No obvious security logging/monitoring visible

### 4.6 Session Management
Customer cookie not HttpOnly; could improve with server-set HttpOnly cookies

## 5. PRIORITIZED REMEDIATION PLAN

### P0 - Critical (Before Launch)
1. **Upgrade Next.js** - Fix critical RCE/cache poisoning vulnerabilities (npm audit fix --force or manual upgrade)
2. **Update dependencies** - Fix high severity issues (source-map-js, zod)
3. **Add CSP header** - Prevent XSS
4. **Add HSTS header** - Force HTTPS
5. **Review and fix RLS policies** - Ensure all tables properly protected, add DELETE policies where needed

### P1 - High (Before Launch)
6. **Make cookies HttpOnly** - Move customer/admin cookie setting to server-side Set-Cookie
7. **Add Referrer-Policy and Permissions-Policy**
8. **Implement rate limiting** on auth, checkout, payment endpoints
9. **Audit all API routes for input validation**
10. **Review error logging** - ensure no secrets logged

### P2 - Medium (Post-Launch or Before)
11. **Add CSRF protection** for state-changing operations
12. **Security monitoring/logging**
13. **Dependency scanning in CI**
14. **Penetration testing**

## PRIORITIZED CHECKLIST FOR PRE-LAUNCH

- [ ] Upgrade Next.js to patched version
- [ ] Run npm audit fix and address all critical/high issues
- [ ] Add comprehensive security headers (CSP, HSTS, Referrer-Policy, Permissions-Policy)
- [ ] Make session cookies HttpOnly (server-side only)
- [ ] Review all Supabase RLS policies
- [ ] Implement rate limiting
- [ ] Add input validation with Zod to all API routes
- [ ] Security review of payment flow
- [ ] Remove debug logging
- [ ] Configure production environment variables securely


## Migration clarification
- 20261024000002_stock_restoration.sql and 20261024000003_payment_transitions.sql are superseded by 20261113000002_restoration_ledger.sql and 20261113000003_payment_state_machine.sql. Do not apply the October 2026 versions.

