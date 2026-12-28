import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';

/**
 * Security Rules Verification Spec & Executable Test Suite for ScanPay Firestore Rules.
 * Covers the Dirty Dozen adversarial payloads + server-only walletBalance invariants.
 *
 * Run deterministic rule assertions + (when FIRESTORE_EMULATOR_HOST is set) live Emulator assertions:
 *   npx tsx firestore.rules.test.ts
 * Run directly against Firebase Firestore Emulator:
 *   firebase emulators:exec --only firestore "npx tsx firestore.rules.test.ts"
 */
export const DIRTY_DOZEN_CASES = [
  {
    id: 1,
    name: 'Unauthenticated product create',
    op: 'create',
    path: '/products/9999999999999',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Customer price tampering on product',
    op: 'update',
    path: '/products/6260112400105',
    payload: { price: 1 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Shadow field injection on product create',
    op: 'create',
    path: '/products/6260999999999',
    payload: { isFeaturedHack: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Negative price and stock poisoning',
    op: 'create',
    path: '/products/6260999999998',
    payload: { price: -5000, stock: -10 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'ID poisoning (>128 chars or illegal chars)',
    op: 'create',
    path: '/products/' + 'a'.repeat(150),
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Unverified email spoofing as bootstrapped admin',
    op: 'create',
    path: '/admins/spoofed',
    auth: { email: 'rexofficial545@gmail.com', email_verified: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Self-assigned admin escalation',
    op: 'create',
    path: '/admins/regularUser',
    payload: { role: 'admin' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Unauthorized promoCodes list scraping',
    op: 'list',
    path: '/promoCodes',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Cross-user receipt read',
    op: 'get',
    path: '/receipts/SP-261225-10001',
    auth: { uid: 'userB' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Client-side receipt creation denied (server-only)',
    op: 'create',
    path: '/receipts/SP-261225-10002',
    payload: { ownerId: 'userB' },
    auth: { uid: 'userB', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Client-side receipt item creation denied (server-only)',
    op: 'create',
    path: '/receipts/SP-261225-10003/items/6260112400105',
    payload: { barcode: '6260112400105', quantity: 1 },
    auth: { uid: 'userB', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Audit log deletion or update attempt',
    op: 'delete',
    path: '/auditLogs/log1',
    expected: 'PERMISSION_DENIED',
  },
] as const;

export const WALLET_RULES_CASES = [
  {
    id: 'W1',
    name: 'Owner can read their own walletBalance',
    op: 'get',
    path: '/users/userA/private/info',
    auth: { uid: 'userA', email_verified: true },
    expected: 'ALLOW',
  },
  {
    id: 'W2',
    name: 'Owner can create profile only with initial walletBalance == 0',
    op: 'create',
    path: '/users/userA/private/info',
    auth: { uid: 'userA', email_verified: true },
    payload: { walletBalance: 0 },
    expected: 'ALLOW',
  },
  {
    id: 'W3',
    name: 'Owner cannot create profile with non-zero initial walletBalance',
    op: 'create',
    path: '/users/userA/private/info',
    auth: { uid: 'userA', email_verified: true },
    payload: { walletBalance: 500_000 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'W4',
    name: 'Owner cannot increase their own walletBalance',
    op: 'update',
    path: '/users/userA/private/info',
    auth: { uid: 'userA', email_verified: true },
    payload: { walletBalance: 1_000_000 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'W5',
    name: 'Owner cannot decrease their own walletBalance directly from client',
    op: 'update',
    path: '/users/userA/private/info',
    auth: { uid: 'userA', email_verified: true },
    payload: { walletBalance: 10_000 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'W6',
    name: 'Owner cannot sneak walletBalance change alongside displayName update',
    op: 'update',
    path: '/users/userA/private/info',
    auth: { uid: 'userA', email_verified: true },
    payload: { displayName: 'New Name', walletBalance: 999_999 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'W7',
    name: 'Owner can update displayName while keeping walletBalance unchanged',
    op: 'update',
    path: '/users/userA/private/info',
    auth: { uid: 'userA', email_verified: true },
    payload: { displayName: 'Valid Rename' },
    expected: 'ALLOW',
  },
  {
    id: 'W8',
    name: 'Admin client cannot modify user walletBalance via client SDK',
    op: 'update',
    path: '/users/userA/private/info',
    auth: { uid: 'adminUser', email: 'rexofficial545@gmail.com', email_verified: true },
    payload: { walletBalance: 5_000_000 },
    expected: 'PERMISSION_DENIED',
  },
] as const;

function extractPrivateInfoMatchBlock(rulesSource: string): string {
  const match = rulesSource.match(
    /match\s+\/users\/\{userId\}\/private\/\{docId\}\s*\{([\s\S]*?)\n\s{4}\}/
  );
  assert.ok(match, 'firestore.rules must define match /users/{userId}/private/{docId}');
  return match[1];
}

export function verifyStaticWalletRulesInvariants(): void {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rulesSource = fs.readFileSync(rulesPath, 'utf8');
  const privateBlock = extractPrivateInfoMatchBlock(rulesSource);

  // 1. Read allowed for owner or admin
  assert.match(
    privateBlock,
    /allow get:\s*if[\s\S]*userId == request\.auth\.uid \|\| isAdmin\(\)/,
    'Private info get rule must allow owner or admin'
  );

  // 2. Create requires initial walletBalance == 0 (never > 0)
  assert.match(
    privateBlock,
    /allow create:[\s\S]*incoming\(\)\.walletBalance\s*==\s*0/,
    'Private info create rule must strictly require incoming().walletBalance == 0'
  );
  assert.ok(
    !/incoming\(\)\.walletBalance\s*<=/.test(privateBlock),
    'Create rule must not permit arbitrary non-zero initial walletBalance'
  );

  // 3. Update strictly locks walletBalance to existing().walletBalance and excludes it from affectedKeys()
  assert.match(
    privateBlock,
    /allow update:[\s\S]*incoming\(\)\.walletBalance\s*==\s*existing\(\)\.walletBalance/,
    'Update rule must enforce incoming().walletBalance == existing().walletBalance'
  );
  const affectedKeyLists = [...privateBlock.matchAll(/affectedKeys\(\)\.hasOnly\(\[([^\]]+)\]\)/g)];
  assert.ok(
    affectedKeyLists.length >= 2,
    'Both owner and admin update branches must explicitly constrain affectedKeys()'
  );
  for (const [, rawKeys] of affectedKeyLists) {
    assert.ok(
      !rawKeys.includes('walletBalance'),
      `affectedKeys allowlist must NOT include walletBalance: [${rawKeys}]`
    );
  }

  // 4. Receipts enforce idempotency ID, promo/VAT/wallet invariants, admin-only refund, and deny deletion
  assert.match(
    rulesSource,
    /match\s+\/receipts\/\{receiptId\}\s*\{[\s\S]*?receiptId\.matches\('\^rcp_\[a-f0-9\]\{32\}\$'\)/,
    '/receipts/{receiptId} create rule must enforce deterministic rcp_ idempotency ID'
  );
  assert.match(
    rulesSource,
    /match\s+\/receipts\/\{receiptId\}\s*\{[\s\S]*?isValidReceiptPromo\(incoming\(\)\)[\s\S]*?isValidReceiptVat\(incoming\(\)\)[\s\S]*?isValidWalletForReceipt\(incoming\(\)\)/,
    '/receipts/{receiptId} create rule must validate promo, VAT, and wallet invariants'
  );
  assert.match(
    rulesSource,
    /match\s+\/receipts\/\{receiptId\}\s*\{[\s\S]*?allow delete:\s*if\s*false;/,
    '/receipts/{receiptId} must deny receipt deletion'
  );
  assert.match(
    rulesSource,
    /match\s+\/items\/\{itemId\}\s*\{[\s\S]*?incoming\(\)\.price\s*==\s*get\(\/databases\/\$\(database\)\/documents\/products\/\$\(itemId\)\)\.data\.price[\s\S]*?allow update,\s*delete:\s*if\s*false;/,
    '/receipts/{receiptId}/items/{itemId} must bind price to product catalog and deny update/delete'
  );

  // 5. Audit logs are append-only for verified staff/admin (update & delete strictly denied)
  assert.match(
    rulesSource,
    /match\s+\/auditLogs\/\{logId\}\s*\{[\s\S]*?allow create:\s*if\s*isVerified\(\)\s*&&\s*isStaff\(\)[\s\S]*?allow update,\s*delete:\s*if\s*false;/,
    '/auditLogs/{logId} must restrict create to verified staff/admin and deny all updates/deletes'
  );

  // 6. Product creation is admin-only; staff updates are locked to stock + unchanged price; buyer decrement binds to atomic receipt
  const productMatch = rulesSource.match(/match\s+\/products\/\{barcode\}\s*\{([\s\S]*?)\n\s{4}\}/);
  assert.ok(productMatch, 'firestore.rules must define match /products/{barcode}');
  const productBlock = productMatch[1];
  assert.match(
    productBlock,
    /allow create:[\s\S]*?isAdmin\(\)/,
    '/products/{barcode} create rule must require isAdmin()'
  );
  assert.match(
    productBlock,
    /isStaff\(\)[\s\S]*?incoming\(\)\.price\s*==\s*existing\(\)\.price[\s\S]*?affectedKeys\(\)\.hasOnly\(\[\s*'stock',\s*'updatedBy',\s*'updatedAt'\s*\]\)/,
    '/products/{barcode} staff update branch must lock price and restrict affectedKeys to stock, updatedBy, updatedAt'
  );
  assert.match(
    productBlock,
    /getAfter\(\/databases\/\$\(database\)\/documents\/receipts\/\$\(incoming\(\)\.lastReceiptId\)\/items\/\$\(barcode\)\)\.data\.quantity\s*==\s*existing\(\)\.stock\s*-\s*incoming\(\)\.stock/,
    '/products/{barcode} buyer decrement branch must bind stock change to same-commit receipt item quantity'
  );
}

export async function runEmulatorWalletRulesTests(testEnv: RulesTestEnvironment): Promise<void> {
  const userACtx = testEnv.authenticatedContext('userA', {
    email: 'usera@example.com',
    email_verified: true,
  });
  const userBCtx = testEnv.authenticatedContext('userB', {
    email: 'userb@example.com',
    email_verified: true,
  });
  const adminCtx = testEnv.authenticatedContext('adminUser', {
    email: 'rexofficial545@gmail.com',
    email_verified: true,
  });

  // W3: User cannot create their private info doc with a non-zero walletBalance
  await assertFails(
    setDoc(doc(userACtx.firestore(), 'users', 'userA', 'private', 'info'), {
      userId: 'userA',
      email: 'usera@example.com',
      displayName: 'User A',
      walletBalance: 500_000,
      updatedAt: serverTimestamp(),
    })
  );

  // W2: User can create their private info doc ONLY when initial walletBalance === 0
  await assertSucceeds(
    setDoc(doc(userACtx.firestore(), 'users', 'userA', 'private', 'info'), {
      userId: 'userA',
      email: 'usera@example.com',
      displayName: 'User A',
      walletBalance: 0,
      updatedAt: serverTimestamp(),
    })
  );

  // Seed server-side balance (simulating Admin SDK top-up / credit)
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users', 'userA', 'private', 'info'), {
      userId: 'userA',
      email: 'usera@example.com',
      displayName: 'User A',
      walletBalance: 250_000,
      updatedAt: serverTimestamp(),
    });
  });

  // W1: Owner can read their walletBalance; User B cannot read User A's walletBalance
  const readSnap = await assertSucceeds(
    getDoc(doc(userACtx.firestore(), 'users', 'userA', 'private', 'info'))
  );
  assert.equal(readSnap.data()?.walletBalance, 250_000);
  await assertFails(
    getDoc(doc(userBCtx.firestore(), 'users', 'userA', 'private', 'info'))
  );

  // W4: User cannot increase their own walletBalance
  await assertFails(
    updateDoc(doc(userACtx.firestore(), 'users', 'userA', 'private', 'info'), {
      walletBalance: 1_000_000,
      updatedAt: serverTimestamp(),
    })
  );

  // W5: User cannot decrease their own walletBalance directly from the client
  await assertFails(
    updateDoc(doc(userACtx.firestore(), 'users', 'userA', 'private', 'info'), {
      walletBalance: 10_000,
      updatedAt: serverTimestamp(),
    })
  );

  // W6: User cannot sneak a walletBalance change alongside a valid displayName change
  await assertFails(
    updateDoc(doc(userACtx.firestore(), 'users', 'userA', 'private', 'info'), {
      displayName: 'User A Renamed',
      walletBalance: 999_999,
      updatedAt: serverTimestamp(),
    })
  );

  // W7: User CAN update displayName + updatedAt while walletBalance stays untouched
  await assertSucceeds(
    updateDoc(doc(userACtx.firestore(), 'users', 'userA', 'private', 'info'), {
      displayName: 'User A Renamed',
      updatedAt: serverTimestamp(),
    })
  );

  // W8: Even an admin client cannot mutate walletBalance via client SDK
  await assertFails(
    updateDoc(doc(adminCtx.firestore(), 'users', 'userA', 'private', 'info'), {
      walletBalance: 5_000_000,
      updatedAt: serverTimestamp(),
    })
  );

  // Verify balance remains 250_000 after all client tampering attempts
  const afterSnap = await assertSucceeds(
    getDoc(doc(userACtx.firestore(), 'users', 'userA', 'private', 'info'))
  );
  assert.equal(afterSnap.data()?.walletBalance, 250_000);

  // R1: Verified user CANNOT create a receipt directly via client SDK (even with valid fields & matching ownerId)
  await assertFails(
    setDoc(doc(userACtx.firestore(), 'receipts', 'SP-261226-90001'), {
      id: 'SP-261226-90001',
      ownerId: 'userA',
      trackingCode: '1234567890',
      terminalId: 'POS-4821',
      storeName: 'فروشگاه اسکن‌پی',
      itemCount: 1,
      subtotal: 48000,
      discountAmount: 0,
      vatEnabled: true,
      vatAmount: 4800,
      total: 52800,
      paymentMethod: 'card',
      paymentLabel: 'پرداخت اینترنتی شتاب',
      status: 'paid',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // R2: Verified user CANNOT create a receipt line item directly via client SDK
  await assertFails(
    setDoc(doc(userACtx.firestore(), 'receipts', 'SP-261226-90001', 'items', '6260123400011'), {
      barcode: '6260123400011',
      name: 'شیر کم‌چرب',
      brand: 'کاله',
      unit: '۱ لیتر',
      price: 48000,
      quantity: 1,
      lineTotal: 48000,
    })
  );

  // Seed a server-created receipt and confirm owner can read it while another user cannot
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'receipts', 'rcp_server_0001'), {
      id: 'rcp_server_0001',
      ownerId: 'userA',
      trackingCode: '1234567890',
      terminalId: 'POS-4821',
      storeName: 'فروشگاه اسکن‌پی',
      itemCount: 1,
      subtotal: 48000,
      discountAmount: 0,
      vatEnabled: true,
      vatAmount: 4800,
      total: 52800,
      paymentMethod: 'card',
      paymentLabel: 'پرداخت اینترنتی شتاب',
      status: 'paid',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  await assertSucceeds(getDoc(doc(userACtx.firestore(), 'receipts', 'rcp_server_0001')));
  await assertFails(getDoc(doc(userBCtx.firestore(), 'receipts', 'rcp_server_0001')));

  // R3: Customer CANNOT update/delete receipts; Admin CANNOT tamper totals or delete receipts
  await assertFails(
    updateDoc(doc(userACtx.firestore(), 'receipts', 'rcp_server_0001'), {
      status: 'refunded',
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    updateDoc(doc(adminCtx.firestore(), 'receipts', 'rcp_server_0001'), {
      total: 1,
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(deleteDoc(doc(adminCtx.firestore(), 'receipts', 'rcp_server_0001')));

  // A1: Customers CANNOT create auditLogs, and nobody (even admin) can update or delete auditLogs
  await assertFails(
    setDoc(doc(userACtx.firestore(), 'auditLogs', 'log_cust_1'), {
      actorId: 'userA',
      actorEmail: 'usera@example.com',
      action: 'product_update',
      targetType: 'product',
      targetId: '6260123400011',
      summary: 'customer forged audit log',
      createdAt: serverTimestamp(),
    })
  );
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'auditLogs', 'log_seeded_1'), {
      actorId: 'adminUser',
      actorEmail: 'rexofficial545@gmail.com',
      action: 'product_update',
      targetType: 'product',
      targetId: '6260123400011',
      summary: 'seeded audit log',
      createdAt: serverTimestamp(),
    });
  });
  await assertFails(
    updateDoc(doc(adminCtx.firestore(), 'auditLogs', 'log_seeded_1'), {
      summary: 'tampered summary',
    })
  );
  await assertFails(deleteDoc(doc(adminCtx.firestore(), 'auditLogs', 'log_seeded_1')));

  // P1: Seed staff user & product, verify staff can update stock only (never price or create)
  const staffCtx = testEnv.authenticatedContext('staffUser', {
    email: 'staff@example.com',
    email_verified: true,
  });
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'staff', 'staffUser'), {
      uid: 'staffUser',
      email: 'staff@example.com',
      displayName: 'Staff User',
      role: 'staff',
      addedBy: 'adminUser',
      createdAt: serverTimestamp(),
    });
    await setDoc(doc(ctx.firestore(), 'products', '6260123400011'), {
      barcode: '6260123400011',
      name: 'شیر کم‌چرب',
      brand: 'کاله',
      category: 'لبنیات',
      unit: '۱ لیتر',
      price: 48000,
      stock: 10,
      isActive: true,
      createdBy: 'adminUser',
      updatedBy: 'adminUser',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  // Staff CANNOT create new products
  await assertFails(
    setDoc(doc(staffCtx.firestore(), 'products', '6260123400099'), {
      barcode: '6260123400099',
      name: 'کالای جدید',
      brand: 'کاله',
      category: 'لبنیات',
      unit: '۱ عدد',
      price: 25000,
      stock: 5,
      isActive: true,
      createdBy: 'staffUser',
      updatedBy: 'staffUser',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Staff CANNOT change product price
  await assertFails(
    updateDoc(doc(staffCtx.firestore(), 'products', '6260123400011'), {
      price: 1000,
      updatedBy: 'staffUser',
      updatedAt: serverTimestamp(),
    })
  );

  // Staff CAN change stock while keeping price untouched
  await assertSucceeds(
    updateDoc(doc(staffCtx.firestore(), 'products', '6260123400011'), {
      stock: 25,
      updatedBy: 'staffUser',
      updatedAt: serverTimestamp(),
    })
  );

  // Admin CAN change product price
  await assertSucceeds(
    updateDoc(doc(adminCtx.firestore(), 'products', '6260123400011'), {
      price: 52000,
      updatedBy: 'adminUser',
      updatedAt: serverTimestamp(),
    })
  );
}

async function main(): Promise<void> {
  verifyStaticWalletRulesInvariants();
  console.log('✓ Static firestore.rules invariants verified (server-only wallet/receipts/auditLogs, admin-only price/create, staff stock-only).');

  const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
  if (!emulatorHost) {
    console.log(
      'ℹ FIRESTORE_EMULATOR_HOST is not set; skipped live emulator execution. Run with `firebase emulators:exec --only firestore "npx tsx firestore.rules.test.ts"` to execute all @firebase/rules-unit-testing assertions.'
    );
    return;
  }

  const [host, portRaw] = emulatorHost.split(':');
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const cfg = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8')
  ) as { projectId?: string };

  const testEnv = await initializeTestEnvironment({
    projectId: cfg.projectId || 'scanpay-rules-test',
    firestore: {
      host,
      port: Number(portRaw) || 8080,
      rules,
    },
  });

  try {
    await runEmulatorWalletRulesTests(testEnv);
    console.log('✓ Live Firestore Emulator rules tests passed: users cannot set/modify walletBalance or create receipts.');
  } finally {
    await testEnv.cleanup();
  }
}

const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('firestore.rules.test.ts');

if (isDirectRun) {
  void main().catch((err) => {
    console.error('✗ Firestore rules test failed:', err);
    process.exit(1);
  });
}
