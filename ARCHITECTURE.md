# Architecture & Tech Stack

## Overview

Multi-tenant SaaS application for university sports/culture association management. Self-hosted on existing Kubernetes cluster. MVP target: weeks.

---

## Frontend Architecture

### Stack

- **React** (SPA)
- **Vite** (build tool & dev server)
- **Tailwind CSS** (styling)
- **TanStack Query** (data fetching, caching, synchronization)
- **shadcn/ui** (component library, customizable for per-association theming)

### Key Decisions

- SPA (separate from backend) allows independent scaling and deployment
- Vite for fast dev experience and simple bundling
- TanStack Query handles caching and server state, reducing backend load
- shadcn/ui provides customizable components for per-association theme support (colors, logos)

### Deployment

- Containerized Docker image
- Static assets + React bundle served from container
- Runs on K8s cluster

---

## Backend Architecture

### Stack

- **Node.js + TypeScript**
- **Express** (HTTP framework)
- **Prisma ORM** (database access, migrations, multi-tenant patterns)
- **Zod** (schema validation for requests, responses, environment)
- **Custom passwordless auth** (email token login, server-side sessions)
- **express-session** (session management)
- **BullMQ** (async job queue)
- **Redis** (session storage + job queue backend)

### Key Decisions

- Express chosen because team knows it well; minimal learning curve
- Custom auth gives full control over passwordless flow and 2FA implementation
- Prisma provides TypeScript-first ORM with excellent multi-tenant support (row-level security)
- Sessions (not JWT) for simpler invalidation and server-side control
- Redis for fast session lookups

### Validation

- **Zod** schemas for:
  - API request body validation
  - API response typing (runtime safety)
  - Environment variable validation at startup
  - Type-safe error responses
- Validation happens at route handler entry points
- Failed validation returns 400 with validation errors

### Job Queue

- **BullMQ** for async background jobs
- Jobs stored in Redis
- Queues:
  - `email`: Send passwordless tokens, announcements, reminders
  - `reminders`: Scheduled activity/payment reminders (Phase 2)
  - `scripts`: LDAP/student verification queries
  - `exports`: CSV export generation
  - `webhooks`: Deliver webhook events to third-party integrations (Phase 2)
- Job workers run in separate Node.js processes or containers
- Automatic retries with exponential backoff
- Dead-letter queue for failed jobs (Phase 2 monitoring)

### Authentication Flow

1. User requests login with email (request validated with Zod)
2. System generates token, enqueues email job
3. Email worker sends via email service with retries
4. User clicks link, token validated
5. Session created in Redis, cookie sent to client
6. Client sends session cookie with subsequent requests
7. Server validates session from Redis

### API Design

#### Web Application API

- RESTful JSON API (internal use only)
- Request/response validated with Zod
- Error responses include error codes and messages
- Tenant ID extracted from subdomain or custom domain, injected into requests
- Session-based authentication (cookies)

#### Public Third-Party Integration API (Phase 2)

- RESTful JSON API for external integrations
- Versioned: `/api/v1/...`
- Resources: members, activities, signups, payments, committees, groups
- Full CRUD operations (read + write)
- API key authentication (per-association)
- Rate limiting (e.g., 1000 requests per hour, configurable per plan)
- Request validation with Zod
- Webhook support for event notifications

**API Key Management:**

- Each association generates API keys in their dashboard
- Keys associated with tenant/association
- Revocation support
- Scopes/permissions (future: fine-grained permissions like "read:members", "write:activities")

**Rate Limiting:**

- Implemented with Redis (counter per API key)
- Returns 429 status when limit exceeded
- Includes rate limit headers (X-RateLimit-Limit, X-RateLimit-Remaining)

**Webhook Support:**

- Associations configure webhook URLs in dashboard
- Events triggered:
  - `member.created`, `member.updated`, `member.deleted`
  - `activity.created`, `activity.updated`, `activity.deleted`, `activity.cancelled`
  - `signup.created`, `signup.cancelled`
  - `payment.received`, `payment.failed`, `payment.refunded`
  - `committee.created`, `committee.updated`, `committee.deleted`
- Webhook payload signed with HMAC-SHA256 for verification
- Automatic retries with exponential backoff for failed webhooks
- Webhook delivery tracked in database for debugging

---

## Database Architecture

### Stack

- **PostgreSQL**
- **Prisma** for migrations and ORM

### Multi-Tenancy Strategy

- **Row-level security (RLS)** at database level for tenant isolation
- Each table has `tenantId` column
- RLS policies prevent queries from returning rows from other tenants
- Tenant ID determined at request time from subdomain/domain routing

### Key Tables (High-Level)

- `associations` (tenants)
- `members`
- `activities`
- `activity_signups`
- `activity_waitlist`
- `payments`
- `sessions`
- `audit_logs`
- `roles`
- `committees`
- `api_keys` (Phase 2: per-association API keys for third-party integrations)
- `webhooks` (Phase 2: webhook endpoint URLs per association)
- `webhook_events` (Phase 2: delivered webhook events log for debugging)

---

## Infrastructure & Deployment

### Hosting

- Self-hosted Kubernetes cluster (existing)
- Docker containers for frontend and backend
- PostgreSQL database (in K8s or managed)
- Redis for session storage (in K8s or managed)

### Containers

1. **Frontend Container**
   - React SPA + static assets
   - Nginx or similar to serve (or Node.js server)

2. **Backend Container**
   - Express server
   - Handles all API requests, auth, business logic
   - Validates requests with Zod
   - Enqueues background jobs with BullMQ

3. **Job Worker Containers** (1 or more)
   - BullMQ workers
   - Process email jobs, scheduled tasks, script execution
   - Can scale independently based on queue depth

4. **Database**
   - PostgreSQL (can be in-cluster or external managed service)

5. **Cache & Queue**
   - Redis (sessions + BullMQ job queue, can be in-cluster or external)

### Domain & Routing

- Subdomains: `assocname.yourdomain.com`
- Custom domains: associations can use their own domain (DNS CNAME to your K8s ingress)
- Ingress routes subdomain/domain to backend, backend determines tenant from domain

---

## Key Architectural Patterns

### Multi-Tenancy

- **Row-level security** at database level (not application level)
- Tenant determined from request domain
- Every query filtered by tenant automatically via RLS policies
- Prevents accidental data leakage

### Sessions & Auth

- Server-side sessions stored in Redis
- Simple to invalidate (delete session)
- Passwordless email token flow
- 2FA implementation deferred to Phase 2

### Payments

- Mollie API integration for recurring payments
- Payment status tracked in database
- Webhook handling for payment updates

### Theming & Customization

- Per-association settings stored in database (colors, logo URL, banner)
- Frontend fetches during initialization
- CSS variables or Tailwind config dynamically injected for theming

### Audit Logging

- All sensitive actions logged to `audit_logs` table
- Includes tenant ID, user ID, action, timestamp, details

---

## Development Setup

### Local Development

- Frontend: `npm run dev` (Vite dev server on port 5173)
- Backend: `npm run dev` (Express on port 3000)
- Job Workers: `npm run workers` (BullMQ workers)
- Database: PostgreSQL in Docker (`docker-compose` file)
- Redis: Redis in Docker

### Configuration

- Environment variables validated at startup with Zod
- `.env.example` documents all required variables
- Environment schemas in `src/config.ts` (or similar)

### Database Migrations

- Use Prisma migrations (`npx prisma migrate dev`)
- Migrations version controlled in repo

### Environment Variables (Backend)

- Database URL (PostgreSQL)
- Redis URL
- Email service credentials (SendGrid, Mailgun, etc.)
- Mollie API key
- Session secret
- Frontend URL (for CORS)

---

## Deployment Process

1. **Code Push** → GitHub/GitLab
2. **CI/CD Pipeline** (GitHub Actions or similar)
   - Run tests
   - Build Docker images (frontend, backend)
   - Push to registry
3. **Deploy to K8s**
   - Update deployments with new image tags
   - Migrations run automatically or via job
4. **Verification**
   - Health checks on both services
   - Smoke tests against staging

---

## Scalability Considerations

- **Frontend**: Stateless, scales horizontally with replicas
- **Backend**: Stateless (sessions in Redis), scales horizontally with replicas
- **Database**: Vertical scaling initially, read replicas if needed later
- **Redis**: Single instance for MVP, cluster/sentinel for HA later

---

## Security

- HTTPS/TLS for all traffic (K8s ingress termination)
- Passwords: Custom auth means no password storage (email token only)
- Session cookies: httpOnly, secure, sameSite flags
- Database: RLS for multi-tenant isolation
- Audit logs for compliance
- Script validation for LDAP/student verification (sandboxed execution or predefined templates)

---

## Quality Assurance & Testing

### Testing Strategy

#### Unit & Integration Tests

- **Jest** for backend testing
  - Test isolated functions (validation, business logic)
  - Test API endpoints with mocked database
  - Test multi-tenant isolation
  - Target 70%+ coverage on critical paths (auth, payments, member management)
- Ephemeral PostgreSQL database for integration tests (Docker container)
- Test fixtures for common data setup

#### End-to-End Tests

- **Playwright** for browser automation
  - Test critical user flows (signup, activity signup, payment, announcements)
  - Test across different user roles (member, trainer, board)
  - Test multi-tenant isolation (different associations don't see each other's data)
  - Run against staging environment

#### Test Environment

- Separate test database (seeded/reset per test)
- Redis test instance
- Mock external services (Mollie, email)

### Code Quality

#### Linting & Formatting

- **ESLint** for code quality rules
- **Prettier** for consistent formatting
- Run on every commit via git hooks
- Enforced in CI/CD

#### Git Hooks

- **Husky** for pre-commit hooks
  - Run Prettier (auto-format)
  - Run ESLint
  - Prevent commits with formatting issues
- Pre-push hooks could run faster tests

#### TypeScript Configuration

- Strict mode enabled (`strict: true`)
- No implicit `any`
- No unused variables
- Full type coverage on public APIs

### CI/CD Pipeline

#### GitHub Actions Workflow

Runs on every commit and pull request:

1. **Lint & Format Check**
   - ESLint
   - Prettier verification
   - TypeScript type check

2. **Test Suite**
   - Unit tests (Jest)
   - Integration tests with ephemeral database
   - Coverage reports

3. **E2E Tests** (on PR)
   - Deploy to staging
   - Run Playwright tests
   - Report results

4. **Security Checks**
   - OWASP dependency scanning
   - Check for hardcoded secrets

5. **Build**
   - Docker image build
   - Image scanning for vulnerabilities

#### Deployment Strategy

- Main branch auto-deploys to staging after all checks pass
- Production deployments require manual approval
- Automated rollback on health check failure

### API Documentation

#### OpenAPI/Swagger

- **OpenAPI 3.0** schema for third-party API (`/api/v1`)
- Generated from Zod schemas where possible
- Tools: **swagger-ui** or **ReDoc** for interactive docs
- Hosted at `/api/docs` (web UI) and `/api/openapi.json` (schema)
- Documents:
  - All endpoints (method, path, parameters)
  - Request/response schemas
  - Authentication (API key)
  - Rate limiting
  - Error responses
  - Webhook events

#### Internal API Docs

- Postman collection or similar for internal endpoints
- Development guide for common tasks

---

## Future Considerations

- **Rust migration**: Hot paths can be rewritten in Rust for performance (weeks 8+)
- **Custom domains**: Phase 2, DNS validation and SSL certificate management
- **CDN**: Frontend assets can be cached on CDN
- **Search**: Elasticsearch for member/activity search if needed
- **Real-time**: WebSockets for live updates (Phase 3+)
- **API for integrations**: Third-party API access with API keys (Phase 4+)

---

## Patterns & Best Practices

### Validation with Zod

- Define schemas for all API inputs and outputs
- Reuse schemas across routes for consistency
- Validation errors provide clear field-level feedback
- Enables better IDE autocomplete and type safety

### Job Queue with BullMQ

- Keep jobs small and idempotent
- Use job IDs for deduplication if needed
- Set appropriate retry counts and backoff strategies
- Process all jobs in separate worker process(es)
- Avoid blocking operations in HTTP handlers

### Multi-Tenancy

- Every job includes `tenantId` in its data
- Workers respect tenant isolation
- Query filters applied consistently across jobs and API routes

### Third-Party API Integration (Phase 2)

- API key authentication separates web app (session) from integrations (API key)
- Rate limiting per API key prevents abuse and allows tiered pricing
- Webhook events queued immediately, delivered asynchronously
- HMAC signatures on webhook payloads enable client verification
- Webhook delivery tracking provides debugging visibility
- API versioning (`/api/v1/`, `/api/v2/`) allows safe evolution

---

## Rationale Summary

This stack prioritizes **speed to MVP** while maintaining **clean architecture** and **multi-tenancy safety**:

- Familiar tools (Express, Prisma) reduce learning curve
- **Zod** provides runtime validation without boilerplate
- **BullMQ** handles async work cleanly from day 1 (email critical path)
- Database-level RLS prevents multi-tenant bugs
- Stateless design allows easy horizontal scaling
- Custom auth provides full control
- Self-hosted on K8s gives full operational ownership
