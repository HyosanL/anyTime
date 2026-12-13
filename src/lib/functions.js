import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';

// Thin wrapper around every onCall Cloud Function, shaped to match the old
// callAdmin()/RPC convention most pages already expect: { ok, status, data }.
// Firebase throws a FunctionsError (e.code like 'permission-denied') instead
// of Supabase's { data, error } tuple — this normalizes that difference so
// most call sites only need their backend call swapped, not their branching.
//
// fnInstance: defaults to the us-central1 instance (where 49 of 54 functions
// actually deployed — setGlobalOptions() in firebase/functions/index.js
// doesn't override auth.js's per-function region:'asia-northeast3'). Callers
// hitting one of the 3 client-callable auth.js functions (signup/deleteAccount/
// geoVerify) must pass `authFunctions` from '../firebase' explicitly.
// opts.timeout(ms): 읽기 호출은 짧게 줄여 느린 망에서 화면이 갇히지 않게 한다(기본 70초 — 쓰기는 그대로 둔다).
export async function callFn(name, payload = {}, fnInstance = functions, opts) {
  try {
    const { data } = await httpsCallable(fnInstance, name, opts)(payload);
    return { ok: true, status: data?.status ?? 'OK', data };
  } catch (e) {
    // SDK 의 code 는 'functions/permission-denied' 형태 — 호출부는 접두어 없이 비교한다.
    return { ok: false, status: e.code?.replace('functions/', '') || 'ERROR', message: e.message, data: null };
  }
}
