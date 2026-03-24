# Phase 06 - Admin Builder and Governance UI

## Goal
Cover the most change-prone admin surface: the quiz builder and its governance workflows.

## Scope
- `src/app/add/page.tsx`
- `src/app/api/quiz-builder/route.ts`
- builder-adjacent helpers already covered in earlier phases where reused

## Suggested Test Files
- `tests/unit/quiz-builder-route.test.ts`
- `tests/component/add-page.test.tsx`

## Required Coverage

### `/api/quiz-builder`
- auth and RBAC:
  - unauthorized read
  - unauthorized mutation
  - invalid origin for session-backed mutation
  - rate-limited mutation returns `429` with retry-after metadata
- payload validation:
  - invalid JSON body
  - oversized payload
  - too many images
  - non-JPEG image rejection
  - malformed topic/quiz ids
  - invalid lifecycle action
- content behavior:
  - create draft quiz from builder JSON
  - update existing quiz
  - missing quiz lookup paths return stable error shape
  - lifecycle listing filter works
  - cache invalidation is invoked after successful mutation
- governance behavior:
  - comment
  - flag
  - resolve flag
  - rollback
  - publish / request changes / archive flows where not already covered elsewhere

### `src/app/add/page.tsx`
- session bootstrap:
  - unauthorized state
  - authorized viewer/editor/admin state
- auth form:
  - invalid token error
  - success loads admin session and topics
- topic/quiz selection:
  - slug validation
  - duplicate detection
  - existing quiz selection
- quiz parsing:
  - malformed JSON error
  - parsed questions populate preview state
  - image file validation and preview generation
- save flow:
  - success path resets the right state and reloads topics
  - server error path surfaces message
- lifecycle actions:
  - comment submit
  - flag submit
  - resolve flag
  - rollback
  - publish/request changes/archive buttons call correct payloads
- cleanup:
  - object URLs for previews are revoked on replacement/unmount

## Exit Criteria
- The admin builder can be refactored without depending on manual click-through checks.
- Governance regressions are caught both at route level and at UI intent level.
