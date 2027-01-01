# SchoolFit Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Single-Owner PII Isolation**: Every `/users/{userId}` document contains personal account email and school settings; only the authenticated, email-verified user whose `request.auth.uid == userId` may read, create, update, or delete their own document. Collection-wide `list` on `/users` is forbidden.
2. **Master Gate Subcollection Ownership**: Every `/users/{userId}/todos/{todoId}` and `/users/{userId}/ddays/{ddayId}` document cannot exist without a valid parent `/users/{userId}` document owned by `request.auth.uid`, and its `ownerId` field must strictly match `request.auth.uid` and `userId`.
3. **Strict Schema & Bounded Payloads**: Every write validates exact keys (`hasAll`/`hasOnly` on create, `affectedKeys().hasOnly(...)` on update), strict types, string length caps, regex date/ID validation, bounded array sizes (`savedProfiles <= 5`, `userAllergies <= 19`, `readNoticeIds <= 100`, `bookmarkedNoticeIds <= 100`), immutable `uid`/`ownerId`/`createdAt`, and server timestamp integrity (`request.time`).
4. **Secure List Queries**: `allow list` on `/users/{userId}/todos` and `/users/{userId}/ddays` explicitly evaluates `resource.data.ownerId == request.auth.uid` alongside owner path checks.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Cross-User Read (`GET /users/victimUid`)**: Authenticated as `attackerUid`, attempting to read another user's profile/email.
2. **User Scraping (`LIST /users`)**: Attempting to list all users in the database.
3. **Identity Spoofing on Create (`CREATE /users/attackerUid` with `uid: "victimUid"`)**: Attempting to write mismatched owner UID.
4. **Shadow Field Injection (`CREATE /users/attackerUid` with extra `isAdmin: true`)**: Extra undeclared ghost field rejected by `hasOnly`.
5. **Unverified Email Write**: Authenticated token with `email_verified: false` attempting to create/update settings or todos.
6. **Orphaned Subcollection Write (`CREATE /users/attackerUid/todos/t1` when parent `/users/attackerUid` does not exist)**: Rejected by Master Gate `exists/get` on parent doc.
7. **ID Poisoning (`CREATE /users/attackerUid/todos/invalid$id!with*badchars` or >128 chars)**: Rejected by `isValidId(todoId)`.
8. **Client Timestamp Forgery (`CREATE /users/attackerUid/todos/t1` with client-provided `createdAt` != `request.time`)**: Rejected by temporal integrity check.
9. **Immutable Field Tampering (`UPDATE /users/attackerUid/todos/t1` modifying `ownerId` or `createdAt`)**: Rejected by `affectedKeys().hasOnly(...)` and immutability gate.
10. **Value Poisoning on Update (`UPDATE /users/attackerUid/todos/t1` setting `title` to 500-char string or boolean)**: Rejected by `isValidTodo(incoming())`.
11. **Unbounded Array Abuse (`UPDATE /users/attackerUid` setting `userAllergies` with 50 items or non-integer element)**: Rejected by array size and element type guard.
12. **Invalid Date Format (`CREATE /users/attackerUid/ddays/d1` with `date: "tomorrow"`)**: Rejected by `^[0-9]{4}-[0-9]{2}-[0-9]{2}$` regex check.
