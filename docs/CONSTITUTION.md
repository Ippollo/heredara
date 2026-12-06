# 🏛️ Project Constitution: Heredara

**Created**: 2026-02-03  
**Status**: Active

---

## 1. Code Quality Principles

### Component Design

- **Prefer small, single-purpose components**. If a component does more than one thing, it should be split—unless the things are inherently coupled in that feature.

### TypeScript Strictness

- **Enforce `strict: true` and avoid `any` types**.
- Allow `any` only with a comment explaining why (`// @ts-expect-error` or `// eslint-disable-next-line` with justification).
- **Consider `unknown` as a safer alternative** when the type is truly unpredictable.

### File Organization

- **Feature-based structure** rather than type-based.
- Shared utilities go in `/shared`.

### Styling

- **Mandate Tailwind CSS v4** for consistency.
- **Documented exceptions**:
    - Component libraries (shadcn/ui, Radix) that bring their own styles are fine.
    - One-off CSS modules for truly exceptional cases with team review.

### Code Formatting

- **Prettier** as the canonical formatter—run `npm run format` before commits.
- **4-space indentation** for all files.
- **Single quotes** in JS/TS (enforced by Prettier config).
- **Trailing commas** in multi-line objects/arrays.
- **Tailwind conventions**: Use modern shorthand (`shrink-0` not `flex-shrink-0`, `z-100` not `z-[100]`).

### Documentation Standards

**When to Document**:

- **Public functions/components**: JSDoc comments for API surface.
- **Complex logic**: Inline comments explaining "why," not "what."
- **Non-obvious types**: Document intent with comments.

**When to Skip**:

- Self-explanatory code (clear names, simple logic).
- Private utility functions with obvious purpose.

---

## 2. Testing Standards

### Philosophy

- **"Test critical paths" over arbitrary coverage percentages**.
- New features should include tests for their critical paths.
- Coverage numbers are a signal, not a goal.

### Unit Testing

- **Business logic**: Comprehensive unit tests required.
- **UI components**: Test components with conditional logic, state management, or user interactions.
- **Skip pure presentational components** (buttons, cards, layouts) unless they're in a component library.

### Integration Testing

- **Both mocked and real tests, strategically**:
    - Use mocked tests for fast feedback during development.
    - Use real integration tests in staging for critical external services (Firebase, Vertex AI).

### E2E Testing

- **Nice-to-have initially, required for mature products**.
- Use browser-based E2E tests (Playwright, Cypress) for critical user flows.

---

## 3. UX & Accessibility Requirements

### Platform Support

- **Responsive for both mobile and desktop**.
- **Desktop-first development** approach.

### Accessibility

- **Best effort** WCAG compliance.
- Ensure keyboard navigation and screen reader support for critical flows.

### Design System

- **Centralized design system** for colors, spacing, and typography.
- Document in `docs/DESIGN_SYSTEM.md` (to be created).

### Loading States

**Tiered feedback based on operation duration**:

- **0-300ms**: No feedback (imperceptible).
- **300ms-3s**: Inline spinner/skeleton.
- **3s+**: Progress indicator with messaging.

### Error Handling (UX)

**Standard pattern for user-facing errors**:

- **User-friendly message** (not technical errors).
- **Actionable guidance** (what to do next).
- **Retry mechanism** (for transient failures).
- **Fallback options** (graceful degradation).

---

## 4. Performance Constraints

### Audio Latency

- **Target**: <1s TTFB for production.
- **Acceptable for demos**: <3s TTFB.

### Bundle Size

- **Target**: <200KB initial JS bundle (gzipped).
- **Total**: <500KB total assets.

### API Response Times

- **Critical paths**: p95 <500ms.
- **AI operations**: p95 <2s.

### Cost Constraints

- **GPU instances (Vertex AI)**: $10/month budget to start.
- **Enforce auto-scale to zero during off-hours** to minimize costs.

### AI/LLM Operations

**User Experience**:

- **Always provide loading states** for AI calls (per Section 3 tiered feedback).
- **Graceful fallbacks** when AI services are unavailable.
- **Timeout handling**: Set reasonable timeouts (10s for voice, 30s for complex AI).

**Cost Management**:

- **Log token usage** for budget monitoring.
- **Implement caching** where appropriate (e.g., repeated prompts).
- **Rate limiting**: Prevent runaway costs from abuse.

**Error Handling**:

- **Retry logic**: Implement exponential backoff for transient failures.
- **User-friendly errors**: Translate technical AI errors into actionable messages.

---

## 5. Architecture Preferences

### Firebase as IAM Proxy

- **Route sensitive API calls through Firebase Functions** for security.
- Direct client calls are acceptable only for public, non-sensitive APIs.

### State Management

- **Zustand** for most applications.
- **React Context** for simple cases (theming, auth state).

### Error Handling (Technical)

- **Global error boundary** for React components.
- **Structured logging** to Firebase Crashlytics or equivalent.
- Log errors with context (user ID, action, timestamp).

### Service Layer Pattern

- **Wrap all external integrations** in dedicated service files (e.g., `elevenLabsService.ts`, `firebaseConfig.ts`).
- Services should expose clean, typed interfaces.

### Dependency Management

**Adding Dependencies**:

- **Prefer established libraries** over custom implementations.
- **Audit before adding**: Check bundle size impact and maintenance status.
- **Justify the choice**: Explain why the dependency is needed.

**Bundle Size Awareness**:

- **Check impact**: Verify bundle size stays within targets (Section 4).
- **Tree-shaking**: Prefer libraries that support tree-shaking.
- **Lazy loading**: Consider code-splitting for large dependencies.

### Production Safeguards

- **Mandatory confirmations for destructive operations** (deletes, deployments, data migrations).
- This is a **LIVE PRODUCTION APP**—always confirm before making changes that affect user data.

---

## 6. Security & Data Protection

### API Key Management

- **Never commit secrets** to version control.
- Use Firebase environment configuration or `.env` files (gitignored).
- Rotate keys immediately if accidentally exposed.

### Input Validation

- **Validate all user inputs** before processing.
- Sanitize data before storing in Firestore.
- Use TypeScript types as first line of defense, but validate at runtime.

### Authentication & Authorization

- **Firebase Auth** as the primary authentication layer.
- Verify user permissions before sensitive operations.
- Use Firebase Security Rules for Firestore/Storage access control.

### Rate Limiting

- **Implement rate limits** on Cloud Functions exposed to public endpoints.
- Use Firebase App Check for abuse prevention.

---

## Governance

### How These Principles Guide Development

1. **Refuse any plan that violates Section 4 (Performance Constraints)** without explicit user approval.
2. **Flag violations of Section 5 (Architecture Preferences)** during code review.
3. **Test coverage** (Section 2) must be verified for critical paths before merging.
4. **Production safeguards** (Section 5) are non-negotiable—no exceptions.
5. **Security guidelines** (Section 6) are non-negotiable for production code.
6. **AI/LLM operations** (Section 4) must follow loading state and error handling patterns.
7. **Bundle size** (Section 4) must be verified when adding dependencies.

### Living Document

This constitution can be updated as the project evolves. Changes should be:

- Discussed with the team.
- Documented with a rationale.
- Reflected in this document with a changelog entry.

---

## Changelog

- **2026-02-03**: Initial constitution created via `/constitution` workflow.
- **2026-02-03**: Enhanced constitution with Security, Formatting, Documentation, AI/LLM, and Dependency guidelines to improve AI agent consistency.
