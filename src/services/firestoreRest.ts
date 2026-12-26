import { auth, FIREBASE_PROJECT_ID, FIRESTORE_DATABASE_ID } from '../lib/firebase';

export const REST_SERVER_TIMESTAMP = Symbol('REST_SERVER_TIMESTAMP');

type RestFieldValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: RestFieldValue[] } }
  | { mapValue: { fields: Record<string, RestFieldValue> } };

function docResourceName(docPath: string): string {
  const clean = docPath.replace(/^\/+|\/+$/g, '');
  return `projects/${FIREBASE_PROJECT_ID}/databases/${FIRESTORE_DATABASE_ID}/documents/${clean}`;
}

function encodeRestValue(val: unknown): RestFieldValue | undefined {
  if (val === undefined || val === REST_SERVER_TIMESTAMP) return undefined;
  if (val === null) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { integerValue: '0' };
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (val instanceof Date) return { timestampValue: val.toISOString() };
  if (Array.isArray(val)) {
    const values = val
      .map((item) => encodeRestValue(item))
      .filter((v): v is RestFieldValue => v !== undefined);
    return { arrayValue: { values } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, RestFieldValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      const encoded = encodeRestValue(v);
      if (encoded !== undefined) fields[k] = encoded;
    }
    return { mapValue: { fields } };
  }
  return undefined;
}

function encodeRestDocument(
  data: Record<string, unknown>,
  docPath: string
): {
  fields: Record<string, RestFieldValue>;
  serverTimestampFields: string[];
  fieldPaths: string[];
} {
  const fields: Record<string, RestFieldValue> = {};
  const serverTimestampFields: string[] = [];
  const fieldPaths: string[] = [];

  for (const [key, val] of Object.entries(data)) {
    if (val === undefined) continue;
    fieldPaths.push(key);
    if (val === REST_SERVER_TIMESTAMP) {
      serverTimestampFields.push(key);
      continue;
    }
    const encoded = encodeRestValue(val);
    if (encoded !== undefined) {
      fields[key] = encoded;
    }
  }

  void docPath;
  return { fields, serverTimestampFields, fieldPaths };
}

async function getOptionalFirebaseToken(): Promise<string | null> {
  const current = auth.currentUser;
  if (!current) return null;
  try {
    return await current.getIdToken();
  } catch {
    return null;
  }
}

export async function restGetDoc(
  docPath: string
): Promise<{ exists: boolean; data?: Record<string, unknown> }> {
  const token = await getOptionalFirebaseToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`/api/firestore/doc?path=${encodeURIComponent(docPath)}`, {
    method: 'GET',
    headers,
  });
  const json = (await res.json()) as {
    ok?: boolean;
    exists?: boolean;
    data?: Record<string, unknown>;
    code?: string;
    error?: string;
  };
  if (!res.ok || !json.ok) {
    throw new Error(json.error || `Firestore REST get failed (${res.status})`);
  }
  return { exists: Boolean(json.exists), data: json.data };
}

export async function restRunQuery(params: {
  collectionId: string;
  parentPath?: string;
  whereField?: string;
  whereOp?: 'EQUAL';
  whereValue?: string | boolean | number;
  limitCount?: number;
}): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  const token = await getOptionalFirebaseToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const structuredQuery: Record<string, unknown> = {
    from: [{ collectionId: params.collectionId }],
    limit: params.limitCount ?? 100,
  };

  if (params.whereField !== undefined && params.whereValue !== undefined) {
    structuredQuery.where = {
      fieldFilter: {
        field: { fieldPath: params.whereField },
        op: params.whereOp ?? 'EQUAL',
        value: encodeRestValue(params.whereValue),
      },
    };
  }

  const res = await fetch('/api/firestore/query', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      parentPath: params.parentPath,
      structuredQuery,
    }),
  });

  const json = (await res.json()) as {
    ok?: boolean;
    docs?: Array<{ id: string; data: Record<string, unknown> }>;
    error?: string;
  };
  if (!res.ok || !json.ok || !Array.isArray(json.docs)) {
    throw new Error(json.error || `Firestore REST query failed (${res.status})`);
  }
  return json.docs;
}

export interface RestWriteInput {
  type: 'set' | 'update' | 'delete';
  path: string;
  data?: Record<string, unknown>;
}

export async function restCommitWrites(writesInput: RestWriteInput[]): Promise<void> {
  const token = await getOptionalFirebaseToken();
  if (!token) {
    throw new Error('Authentication required for Firestore write.');
  }

  const writes: Array<Record<string, unknown>> = [];
  for (const w of writesInput) {
    const name = docResourceName(w.path);
    if (w.type === 'delete') {
      writes.push({ delete: name });
      continue;
    }

    const encoded = encodeRestDocument(w.data ?? {}, w.path);
    const updateTransforms = encoded.serverTimestampFields.map((fieldPath) => ({
      fieldPath,
      setToServerValue: 'REQUEST_TIME',
    }));

    const writeObj: Record<string, unknown> = {
      update: {
        name,
        fields: encoded.fields,
      },
    };

    if (w.type === 'update') {
      writeObj.updateMask = { fieldPaths: encoded.fieldPaths };
      writeObj.currentDocument = { exists: true };
    }
    if (updateTransforms.length > 0) {
      writeObj.updateTransforms = updateTransforms;
    }

    writes.push(writeObj);
  }

  const res = await fetch('/api/firestore/commit', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ writes }),
  });

  const json = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || !json.ok) {
    throw new Error(json.error || `Firestore REST commit failed (${res.status})`);
  }
}
