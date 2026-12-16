# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Default Deny**: All unspecified paths under `/databases/{database}/documents` are denied.
2. **Verified Identity & Ownership**: Every write requires `request.auth != null` and `request.auth.token.email_verified == true`. Every document's `ownerId` (or `uid`) must equal `request.auth.uid` on creation and remain immutable on update.
3. **Master Gate on Episodes**: Every document in `/titles/{titleId}/episodes/{episodeId}` must verify that the parent `/titles/{titleId}` document exists (`exists(...)`) and is owned by `request.auth.uid` (`get(...).data.ownerId == request.auth.uid`), and `incoming().titleId == titleId`.
4. **Strict Keys & No Shadow Fields**: Every create enforces `keys().hasAll(...)` and `keys().hasOnly(...)`; every update enforces `affectedKeys().hasOnly(...)` and preserves `createdAt` and `ownerId`.
5. **Server Timestamps**: `createdAt` on create and `updatedAt` on create/update must equal `request.time`.
6. **ID & Field Length Caps**: All document IDs match `^[a-zA-Z0-9_\\-]+$` with length <= 128; URLs <= 2048 chars; titles <= 160/180 chars; synopses <= 1200/800 chars.
7. **Scoped List Queries**: Every `allow list` rule evaluates `resource.data.ownerId == request.auth.uid` directly in the rule so unauthorized scraping fails at the server.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Title Create**: Create `/titles/t1` with `request.auth == null` -> `PERMISSION_DENIED`.
2. **Unverified Email Write**: Create `/titles/t1` with `email_verified: false` -> `PERMISSION_DENIED`.
3. **Identity Spoofing on Create**: Create `/titles/t1` with `ownerId: "victim-uid"` as `"attacker-uid"` -> `PERMISSION_DENIED`.
4. **Shadow Field Injection**: Create `/titles/t1` including an extra key `isAdmin: true` -> `PERMISSION_DENIED`.
5. **Client Timestamp Forgery**: Create `/titles/t1` with `createdAt` set to a client-chosen past timestamp -> `PERMISSION_DENIED`.
6. **ID Poisoning Attack**: Create `/titles/${"a".repeat(200)}` or `/titles/bad$id` -> `PERMISSION_DENIED`.
7. **Oversized URL Exhaustion**: Create `/titles/t1` with `heroBannerUrl` of length 5000 -> `PERMISSION_DENIED`.
8. **Cross-Owner Read/List Scraping**: List `/titles` without `where('ownerId', '==', auth.uid)` or get another user's `/titles/victimTitle` -> `PERMISSION_DENIED`.
9. **Owner Transfer on Update**: Update `/titles/t1` changing `ownerId` to another UID -> `PERMISSION_DENIED`.
10. **Orphaned Episode Injection**: Create `/titles/nonexistent/episodes/ep1` -> `PERMISSION_DENIED`.
11. **Cross-User Episode Injection**: Create `/titles/victimTitle/episodes/ep1` as attacker -> `PERMISSION_DENIED`.
12. **WatchProgress Type Poisoning**: Update `/watchProgress/p1` with `positionSeconds: -50` or string `"100"` -> `PERMISSION_DENIED`.
