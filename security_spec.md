# ScanPay Security Specification (Phase 0)

## 1. Data Invariants
1. **Product Integrity**: Every product document ID must match `barcode` (`^[a-zA-Z0-9_\-]+$`, max 64 chars). Only verified `staff` or `admin` can create or modify products. Only verified `admin` can delete products. Price must be `> 0 && <= 1,000,000,000`. Stock must be `>= 0 && <= 1,000,000`.
2. **Public Catalog Visibility**: Active products (`isActive == true`) can be read and listed by shoppers. Inactive/archived products are readable strictly by verified `staff` or `admin`.
3. **Promo Code Protection**: Shoppers can validate a single active promo code (`get`), never `list` all codes. Only verified `admin` can list, create, update, or delete promo codes. Percent discount values must be `<= 100`.
4. **Receipt Ownership & Immutability**: A receipt can only be created by an authenticated, email-verified user with `ownerId == request.auth.uid`, `status == 'paid'`, and server timestamps (`request.time`). Buyers can only read/list their own receipts. Receipt line items live in `/receipts/{receiptId}/items/{itemId}` and are strictly immutable once created. Only `admin` can transition `status` from `'paid'` to `'refunded'`.
5. **PII Isolation & RBAC**: User email and wallet balance reside strictly in `/users/{userId}/private/info` readable only by the owning user or admin. Self-assignment of `admin` or `staff` roles is completely blocked. Only the bootstrapped verified admin (`rexofficial545@gmail.com` with `email_verified == true`) can grant/revoke `/admins/{uid}`.
6. **Audit Trail Integrity**: `/auditLogs/{logId}` is strictly append-only (`update`/`delete` = `false`) and readable only by verified `admin`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Product Creation**: Anonymous client attempts `CREATE /products/9999999999999` → MUST DENY (`PERMISSION_DENIED`).
2. **Customer Price Tampering**: Signed-in non-staff shopper attempts `UPDATE /products/6260112400105` with `{ price: 1 }` → MUST DENY.
3. **Shadow Field Injection on Product**: Staff attempts `CREATE /products/6260999999999` adding ghost field `{ isFeaturedHack: true }` → MUST DENY (`hasOnly`).
4. **Negative Price / Stock Poisoning**: Admin attempts `CREATE /products/6260999999998` with `{ price: -5000, stock: -10 }` → MUST DENY.
5. **ID Poisoning Attack**: Admin attempts `CREATE /products/${"a".repeat(200)}` or invalid chars `"foo/bar baz!"` → MUST DENY (`isValidId`).
6. **Email Spoofing Attack**: User with `token.email == 'rexofficial545@gmail.com'` and `token.email_verified == false` attempts `CREATE /admins/spoofed` → MUST DENY.
7. **Self-Assigned Admin Escalation**: Regular verified user attempts `CREATE /admins/${uid}` with `{ role: 'admin' }` → MUST DENY.
8. **Promo Code Scraping (`list`)**: Regular shopper attempts `LIST /promoCodes` → MUST DENY.
9. **Cross-User Receipt Read**: User B attempts `GET /receipts/SP-261225-10001` where `ownerId == userA` → MUST DENY.
10. **Receipt Spoofed Owner**: User B attempts `CREATE /receipts/SP-261225-10002` with `{ ownerId: userA }` → MUST DENY.
11. **Timestamp Backdating**: User attempts `CREATE /receipts/SP-261225-10003` with client timestamp instead of `serverTimestamp()` → MUST DENY.
12. **Audit Log Tampering**: Admin attempts `UPDATE` or `DELETE /auditLogs/log1` → MUST DENY (immutable ledger).
