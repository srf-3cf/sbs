import type {
  ReceiptDbAdapter,
  ReceiptDocRef,
  ReceiptDocSnapshot,
  ReceiptQuery,
  ReceiptTx,
} from './receiptCheckout.ts';

const REST_SERVER_TIMESTAMP = Symbol('REST_SERVER_TIMESTAMP');

type FirestoreRestValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreRestValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreRestValue> } };

interface RestErrorPayload {
  error?: {
    code?: number;
    status?: string;
    message?: string;
  };
}

class FirestoreRestHttpError extends Error {
  code: string | number;
  status: number;
  constructor(httpStatus: number, grpcStatus: string | undefined, message: string) {
    super(message);
    this.status = httpStatus;
    this.code = grpcStatus === 'PERMISSION_DENIED' ? 7 : grpcStatus === 'UNAUTHENTICATED' ? 16 : grpcStatus || httpStatus;
  }
}

function decodeRestValue(val: FirestoreRestValue | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('stringValue' in val) return val.stringValue;
  if ('arrayValue' in val) {
    const arr = Array.isArray(val.arrayValue?.values) ? val.arrayValue.values : [];
    return arr.map((item) => decodeRestValue(item));
  }
  if ('mapValue' in val) {
    return decodeRestFields(val.mapValue?.fields);
  }
  return undefined;
}

export function decodeRestFields(fields?: Record<string, FirestoreRestValue>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields || typeof fields !== 'object') return out;
  for (const [key, val] of Object.entries(fields)) {
    const decoded = decodeRestValue(val);
    if (decoded !== undefined) {
      out[key] = decoded;
    }
  }
  return out;
}

function isServerTimestampSentinel(val: unknown): boolean {
  return (
    val === REST_SERVER_TIMESTAMP ||
    (typeof val === 'object' &&
      val !== null &&
      (val as { __restServerTimestamp?: boolean }).__restServerTimestamp === true)
  );
}

function encodeRestValue(val: unknown): FirestoreRestValue | undefined {
  if (val === undefined || isServerTimestampSentinel(val)) return undefined;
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
      .filter((v): v is FirestoreRestValue => v !== undefined);
    return { arrayValue: { values } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreRestValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      const encoded = encodeRestValue(v);
      if (encoded !== undefined) fields[k] = encoded;
    }
    return { mapValue: { fields } };
  }
  return undefined;
}

function encodeRestDocument(data: Record<string, unknown>): {
  fields: Record<string, FirestoreRestValue>;
  serverTimestampFields: string[];
  nonTransformFieldPaths: string[];
} {
  const fields: Record<string, FirestoreRestValue> = {};
  const serverTimestampFields: string[] = [];
  const nonTransformFieldPaths: string[] = [];

  for (const [key, val] of Object.entries(data)) {
    if (val === undefined) continue;
    if (isServerTimestampSentinel(val)) {
      serverTimestampFields.push(key);
      continue;
    }
    const encoded = encodeRestValue(val);
    if (encoded !== undefined) {
      fields[key] = encoded;
      nonTransformFieldPaths.push(key);
    }
  }

  return { fields, serverTimestampFields, nonTransformFieldPaths };
}

function encodeDocPath(docPath: string): string {
  return docPath
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function isRetryableCommitError(err: unknown): boolean {
  if (!(err instanceof FirestoreRestHttpError)) return false;
  return (
    err.status === 409 ||
    err.code === 'ABORTED' ||
    err.code === 'FAILED_PRECONDITION' ||
    err.code === 'ALREADY_EXISTS'
  );
}

export function createCallerFirestoreRestAdapter(config: {
  idToken: string;
  projectId: string;
  databaseId: string;
  apiKey: string;
}): ReceiptDbAdapter {
  const { idToken, projectId, databaseId, apiKey } = config;
  const dbPath = `projects/${projectId}/databases/${databaseId}`;
  const docsBaseUrl =
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}` +
    `/databases/${encodeURIComponent(databaseId)}/documents`;

  const fullResourceName = (docPath: string): string => {
    const clean = docPath.replace(/^\/+|\/+$/g, '');
    return `${dbPath}/documents/${clean}`;
  };

  const relDocPathFromName = (resourceName: string): string => {
    const marker = '/documents/';
    const idx = resourceName.indexOf(marker);
    return idx >= 0 ? resourceName.slice(idx + marker.length) : resourceName;
  };

  const authHeaders = (): Record<string, string> => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  });

  function makeDocRef(docPath: string): ReceiptDocRef {
    const cleanPath = docPath.replace(/^\/+|\/+$/g, '');
    const id = cleanPath.split('/').pop() || '';
    return {
      id,
      path: cleanPath,
      collection(name: string) {
        const colPath = `${cleanPath}/${name}`;
        return {
          doc(subId: string) {
            return makeDocRef(`${colPath}/${subId}`);
          },
          limit(n: number): ReceiptQuery {
            return {
              limit(nextN: number) {
                return {
                  limit: this.limit,
                  _parentPath: cleanPath,
                  _collectionId: name,
                  _limit: nextN,
                } as ReceiptQuery & { _parentPath: string; _collectionId: string; _limit: number };
              },
              _parentPath: cleanPath,
              _collectionId: name,
              _limit: n,
            } as ReceiptQuery & { _parentPath: string; _collectionId: string; _limit: number };
          },
        };
      },
    };
  }

  async function runStructuredQuery(
    parentDocPath: string | null,
    structuredQuery: Record<string, unknown>
  ): Promise<ReceiptDocSnapshot[]> {
    const suffix = parentDocPath ? `/${encodeDocPath(parentDocPath)}` : '';
    const url = `${docsBaseUrl}${suffix}:runQuery?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ structuredQuery }),
      signal: AbortSignal.timeout(10000),
    });

    const raw = (await res.json().catch(() => [])) as
      | Array<{ document?: { name?: string; fields?: Record<string, FirestoreRestValue> } }>
      | RestErrorPayload;

    if (!res.ok) {
      const errObj = !Array.isArray(raw) ? raw.error : undefined;
      throw new FirestoreRestHttpError(
        res.status,
        errObj?.status,
        errObj?.message || `Firestore REST query failed (${res.status})`
      );
    }

    const rows = Array.isArray(raw) ? raw : [];
    return rows
      .filter((r) => r.document && r.document.fields)
      .map((r) => {
        const name = r.document?.name || '';
        const id = name.split('/').pop() || '';
        const decoded = decodeRestFields(r.document?.fields);
        return {
          exists: true,
          id,
          data: () => decoded,
        };
      });
  }

  async function batchGetDocs(docPaths: string[]): Promise<
    Map<
      string,
      {
        exists: boolean;
        id: string;
        updateTime?: string;
        data?: Record<string, unknown>;
      }
    >
  > {
    const results = new Map<
      string,
      { exists: boolean; id: string; updateTime?: string; data?: Record<string, unknown> }
    >();
    const uniquePaths = Array.from(new Set(docPaths.map((p) => p.replace(/^\/+|\/+$/g, ''))));
    const BATCH_LIMIT = 90;

    for (let i = 0; i < uniquePaths.length; i += BATCH_LIMIT) {
      const chunk = uniquePaths.slice(i, i + BATCH_LIMIT);
      const url = `${docsBaseUrl}:batchGet?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          documents: chunk.map(fullResourceName),
        }),
        signal: AbortSignal.timeout(10000),
      });

      const raw = (await res.json().catch(() => [])) as
        | Array<{
            found?: {
              name?: string;
              fields?: Record<string, FirestoreRestValue>;
              updateTime?: string;
            };
            missing?: string;
          }>
        | RestErrorPayload;

      if (!res.ok) {
        const errObj = !Array.isArray(raw) ? raw.error : undefined;
        throw new FirestoreRestHttpError(
          res.status,
          errObj?.status,
          errObj?.message || `Firestore REST batchGet failed (${res.status})`
        );
      }

      const entries = Array.isArray(raw) ? raw : [];
      for (const entry of entries) {
        if (entry.found?.name) {
          const relPath = relDocPathFromName(entry.found.name);
          const id = relPath.split('/').pop() || '';
          results.set(relPath, {
            exists: true,
            id,
            updateTime: entry.found.updateTime,
            data: decodeRestFields(entry.found.fields),
          });
        } else if (entry.missing) {
          const relPath = relDocPathFromName(entry.missing);
          const id = relPath.split('/').pop() || '';
          results.set(relPath, { exists: false, id });
        }
      }
    }

    return results;
  }

  return {
    doc(docPath: string) {
      return makeDocRef(docPath);
    },

    async getDoc(docPath: string) {
      const cleanPath = docPath.replace(/^\/+|\/+$/g, '');
      const id = cleanPath.split('/').pop() || '';
      const url = `${docsBaseUrl}/${encodeDocPath(cleanPath)}?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${idToken}` },
        signal: AbortSignal.timeout(10000),
      });

      if (res.status === 404) {
        return { exists: false, id, data: () => undefined };
      }

      const payload = (await res.json().catch(() => ({}))) as {
        fields?: Record<string, FirestoreRestValue>;
      } & RestErrorPayload;

      if (!res.ok) {
        throw new FirestoreRestHttpError(
          res.status,
          payload.error?.status,
          payload.error?.message || `Firestore REST get failed (${res.status})`
        );
      }

      const decoded = decodeRestFields(payload.fields);
      return {
        exists: true,
        id,
        data: () => decoded,
      };
    },

    async queryCollection(collectionPath, whereField, whereValue, limitCount) {
      const encodedValue = encodeRestValue(whereValue);
      return runStructuredQuery(null, {
        from: [{ collectionId: collectionPath }],
        where: {
          fieldFilter: {
            field: { fieldPath: whereField },
            op: 'EQUAL',
            value: encodedValue,
          },
        },
        limit: limitCount,
      });
    },

    async listSubcollection(parentDocPath, subcollection, limitCount) {
      return runStructuredQuery(parentDocPath, {
        from: [{ collectionId: subcollection }],
        limit: limitCount,
      });
    },

    async runTransaction<T>(fn: (tx: ReceiptTx) => Promise<T>): Promise<T> {
      const maxAttempts = 3;

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const readUpdateTimes = new Map<string, string>();
        const missingReads = new Set<string>();
        const stagedWrites: Array<Record<string, unknown>> = [];

        type PendingGet = {
          docPath: string;
          resolve: (snap: ReceiptDocSnapshot) => void;
          reject: (err: unknown) => void;
        };
        let pendingGets: PendingGet[] = [];
        let flushScheduled = false;

        const flushPendingGets = async () => {
          const batch = pendingGets;
          pendingGets = [];
          flushScheduled = false;
          if (batch.length === 0) return;

          try {
            const fetched = await batchGetDocs(batch.map((b) => b.docPath));
            for (const item of batch) {
              const found = fetched.get(item.docPath);
              if (!found || !found.exists) {
                missingReads.add(item.docPath);
                item.resolve({
                  exists: false,
                  id: item.docPath.split('/').pop() || '',
                  data: () => undefined,
                });
              } else {
                if (found.updateTime) {
                  readUpdateTimes.set(item.docPath, found.updateTime);
                }
                const dataSnapshot = found.data;
                item.resolve({
                  exists: true,
                  id: found.id,
                  data: () => dataSnapshot,
                });
              }
            }
          } catch (err) {
            for (const item of batch) item.reject(err);
          }
        };

        const tx: ReceiptTx = {
          get(ref: ReceiptDocRef) {
            return new Promise<ReceiptDocSnapshot>((resolve, reject) => {
              pendingGets.push({ docPath: ref.path, resolve, reject });
              if (!flushScheduled) {
                flushScheduled = true;
                queueMicrotask(() => {
                  void flushPendingGets();
                });
              }
            });
          },

          async getQuery(query: ReceiptQuery) {
            const q = query as ReceiptQuery & {
              _parentPath: string;
              _collectionId: string;
              _limit: number;
            };
            const docs = await runStructuredQuery(q._parentPath, {
              from: [{ collectionId: q._collectionId }],
              limit: q._limit,
            });
            return { docs };
          },

          set(ref: ReceiptDocRef, data: Record<string, unknown>) {
            const encoded = encodeRestDocument(data);
            const writeObj: Record<string, unknown> = {
              update: {
                name: fullResourceName(ref.path),
                fields: encoded.fields,
              },
            };
            if (encoded.serverTimestampFields.length > 0) {
              writeObj.updateTransforms = encoded.serverTimestampFields.map((fieldPath) => ({
                fieldPath,
                setToServerValue: 'REQUEST_TIME',
              }));
            }
            if (missingReads.has(ref.path)) {
              writeObj.currentDocument = { exists: false };
            } else if (readUpdateTimes.has(ref.path)) {
              writeObj.currentDocument = { updateTime: readUpdateTimes.get(ref.path) };
            }
            stagedWrites.push(writeObj);
          },

          update(ref: ReceiptDocRef, data: Record<string, unknown>) {
            const encoded = encodeRestDocument(data);
            const writeObj: Record<string, unknown> = {
              update: {
                name: fullResourceName(ref.path),
                fields: encoded.fields,
              },
              currentDocument: readUpdateTimes.has(ref.path)
                ? { updateTime: readUpdateTimes.get(ref.path) }
                : { exists: true },
            };
            if (encoded.nonTransformFieldPaths.length > 0) {
              writeObj.updateMask = { fieldPaths: encoded.nonTransformFieldPaths };
            }
            if (encoded.serverTimestampFields.length > 0) {
              writeObj.updateTransforms = encoded.serverTimestampFields.map((fieldPath) => ({
                fieldPath,
                setToServerValue: 'REQUEST_TIME',
              }));
            }
            stagedWrites.push(writeObj);
          },

          delete(ref: ReceiptDocRef) {
            stagedWrites.push({
              delete: fullResourceName(ref.path),
              currentDocument: readUpdateTimes.has(ref.path)
                ? { updateTime: readUpdateTimes.get(ref.path) }
                : { exists: true },
            });
          },
        };

        const result = await fn(tx);
        if (stagedWrites.length === 0) {
          return result;
        }

        const commitUrl = `${docsBaseUrl}:commit?key=${encodeURIComponent(apiKey)}`;
        const res = await fetch(commitUrl, {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ writes: stagedWrites }),
          signal: AbortSignal.timeout(15000),
        });

        const payload = (await res.json().catch(() => ({}))) as RestErrorPayload;
        if (!res.ok) {
          const err = new FirestoreRestHttpError(
            res.status,
            payload.error?.status,
            payload.error?.message || `Firestore REST commit failed (${res.status})`
          );
          if (attempt < maxAttempts && isRetryableCommitError(err)) {
            continue;
          }
          throw err;
        }

        return result;
      }

      throw new Error('Transaction exceeded maximum retry attempts.');
    },

    now() {
      return { __restServerTimestamp: true };
    },

    toIsoString(value: unknown) {
      if (typeof value === 'string') return value;
      if (
        value &&
        typeof value === 'object' &&
        'toDate' in value &&
        typeof (value as { toDate?: unknown }).toDate === 'function'
      ) {
        return (value as { toDate: () => Date }).toDate().toISOString();
      }
      return new Date().toISOString();
    },
  };
}
