# Staging Verification Report

**Run date:** 2026-12-08  
**Target:** Local app at `http://127.0.0.1:3000`  
**Environment observed:** Existing Vite development process; no staging database was configured.  
**Data safety:** No CRUD mutations or nursery records were created, changed, or deleted.

| Test Name | Steps Executed | Expected Result | Actual Result | Pass/Fail Status |
|---|---|---|---|---|
| Production startup | Ran `npm start` with `NODE_ENV=production` and `PORT=3101`. | Server starts and listens on the configured port. | Process exited before database connection with `DB_PASSWORD must be configured in production.` | FAIL |
| Environment variables | Checked `.env` variable names and whether values were empty; no values were recorded. | Production DB name, user, password, SSL, and required app secrets are configured. | `DB_HOST`, `DB_PORT`, `DB_DATABASE`, and `DB_USERNAME` are non-empty. `DB_PASSWORD` is empty and `DB_SSL` is absent. `SESSION_SECRET` and Super Admin credential variables are non-empty. | FAIL |
| Database connection | Attempted production startup with the available environment. | Application establishes a MySQL connection. | Startup stopped at the missing-password check; no database connection attempt occurred. | BLOCKED |
| MySQL TLS | Checked production DB configuration and attempted production startup. | TLS connection to MySQL succeeds with certificate validation. | `DB_SSL` is absent and startup stopped before connection; no TLS handshake was attempted. | BLOCKED |
| Health endpoint | Requested `GET /api/health` and `GET /health` from port 3000. | Production `/health` returns API JSON. | `/api/health` returned HTTP 200 JSON (`status: ok`). `/health` returned Vite development HTML, not health JSON. Port 3101 had no running service after startup failed. | FAIL for production; dev API check only |
| Valid Super Admin login | Submitted configured Super Admin credentials to the local login endpoint; credentials and token were not printed. | Valid credentials produce an authenticated response. | HTTP 200; response contained `token` and `user`. This was against the local development service, not production/staging. | PASS — local dev only |
| Invalid login | Submitted a nonexistent username and invalid password through API and UI. | Login is rejected without authentication. | API returned HTTP 401; UI displayed “Invalid username/email or password.” | PASS — local dev only |
| Unauthenticated access | Requested `GET /api/farmers` without a token. | Protected API rejects the request. | HTTP 401. | PASS — local dev only |
| SQL injection probe | Submitted one non-destructive login probe containing a quote/Boolean expression. | Probe does not authenticate. | HTTP 401. This tests only the login endpoint and one probe. | PASS — limited probe |
| XSS probe | Entered a script payload in the login field and submitted invalid credentials. | Payload is not executed as script; login is rejected. | Login was rejected; the page title remained unchanged and the UI showed its generic error message. This tests only the login flow and does not establish safety of other output contexts. | PASS — limited probe |
| CSV export | Ran `npm run test`. | CSV escaping tests pass. | 2 tests passed, including formula-prefix neutralization and CSV quoting. No authenticated CSV download was exercised. | PARTIAL |
| CRUD operations | No create, update, or delete requests were run. | CRUD succeeds against isolated staging data. | No isolated staging DB was configured; mutations were intentionally not sent to the configured local DB. | BLOCKED |
| Nursery-admin permissions | No nursery-admin account was available for role-specific requests. | Nursery admin can perform permitted actions and unauthorized actions are denied. | Not executed. Super Admin login does not verify nursery-admin permissions. | BLOCKED |
| Staff permissions | No staff account was available for role-specific requests. | Staff can perform allowed workflows and are denied restricted operations. | Not executed. | BLOCKED |
| Two-nursery isolation | No two-nursery staging fixture was available. | Each nursery can access only its own records. | Not executed; no test nurseries or records were created. | BLOCKED |

## Scores and decision

- **Staging Verification Score: 0/100.** No staging environment or staging database was available, and production startup failed before the app could be tested there. Local development checks are reported separately and are not counted as staging passes.
- **Security Verification Score: 57/100.** Four of seven requested security scenarios had a limited passing probe (invalid login, one SQL-injection login probe, one login-field XSS probe, and unauthenticated API rejection). Nursery-admin authorization, staff authorization, and cross-tenant isolation remain unverified.
- **Failed test cases:** Production startup; required production environment configuration; production `/health` verification.
- **Deployment blockers:** Empty `DB_PASSWORD`; missing `DB_SSL`; database connection and TLS unverified; no isolated staging DB or nursery/staff test accounts; CRUD and cross-tenant tests not run.
- **Production approval decision: NO-GO.** Production startup and database connectivity have not been verified, and role-based plus tenant-isolation tests remain blocked.
