/**
 * GKCE Exam Cell Automation System — API Client
 * Authentic FastAPI + SQLite Backend Integration
 */

import { RoomSeatingMatrix, DepartmentCode } from "@/types";

let cachedBrowserApiBaseUrl: string | null = null;

export function getApiBaseUrl(): string {
  if (typeof window !== "undefined" && cachedBrowserApiBaseUrl !== null) {
    return cachedBrowserApiBaseUrl;
  }
  const envUrl = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    const isLocalLoopback = host === "localhost" || host === "127.0.0.1";
    const pointsToLocalApi =
      !envUrl ||
      /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(envUrl);
    const resolved =
      !isLocalLoopback && pointsToLocalApi
        ? `${window.location.protocol}//${host}:8000/api/v1`
        : envUrl || "http://127.0.0.1:8000/api/v1";
    cachedBrowserApiBaseUrl = resolved;
    return resolved;
  }
  return envUrl || "http://127.0.0.1:8000/api/v1";
}

export const TOKEN_KEY = "gkce_exam_cell_auth_token";
export const AUTH_SESSION_KEY = "gkce_exam_cell_auth_session";

export interface ApiTokenResponse {
  access_token: string;
  token_type: string;
  role: "ROOT" | "INVIGILATOR" | "STUDENT";
  user_id: number;
  email: string;
  full_name: string;
  identifier: string;
  department?: string | null;
}

export interface ApiUserProfile {
  id: number;
  email: string;
  username: string;
  role: "ROOT" | "INVIGILATOR" | "STUDENT";
  full_name: string;
  is_active: boolean;
  department?: string | null;
}

export interface ApiNotificationItem {
  id: number;
  title: string;
  body: string;
  notification_type: string;
  url?: string | null;
  data?: Record<string, unknown> | null;
  is_read: boolean;
  created_at?: string | null;
}

export interface ApiNotificationList {
  items: ApiNotificationItem[];
  unread_count: number;
}

export interface ApiDepartment {
  id: number;
  code: string;
  name: string;
}

export interface ApiStudent {
  id: number;
  roll_number: string;
  name: string;
  department_id: number;
  department_code?: string;
  semester: number;
  section: string;
  academic_year: string;
  email: string;
  phone?: string;
  user_id?: number;
  temp_password?: string | null;
}

export interface ApiRoom {
  id: number;
  room_number: string;
  block: string;
  floor: number | string;
  total_benches: number;
  seats_per_bench: number;
  capacity: number;
  status: string;
  benches_count: number;
}

export interface ApiInvigilatorDutyRecord {
  exam_id: number;
  subject_code: string;
  subject_name: string;
  exam_date: string;
  session: string;
  room_number: string;
  block: string;
}

export interface ApiInvigilator {
  id: number;
  user_id?: number;
  faculty_id: string;
  name: string;
  department_id: number;
  department_code?: string;
  designation: string;
  email: string;
  phone?: string;
  assigned_room?: string;
  subjects_handled?: string;
  temp_password?: string | null;
  total_duties?: number;
  total_exams?: number;
  duty_history?: ApiInvigilatorDutyRecord[];
}

export interface ImportedCredential {
  roll_number: string;
  email: string;
  temp_password: string;
}

export interface ApiStudentImportSummary {
  total_records: number;
  imported_count: number;
  skipped_count: number;
  errors: string[];
  total_errors?: number;
  credentials: ImportedCredential[];
}

export interface ApiInvigilatorCredential {
  faculty_id: string;
  email: string;
  temp_password: string;
}

export interface ApiInvigilatorImportSummary {
  total_records: number;
  imported_count: number;
  skipped_count: number;
  errors: string[];
  total_errors?: number;
  credentials: ApiInvigilatorCredential[];
}

export interface ApiExamImportSummary {
  total_records: number;
  imported_count: number;
  skipped_count: number;
  errors: string[];
  total_errors?: number;
  exams?: ApiExam[];
  auto_allocated_exams_count?: number;
  total_students_allocated?: number;
  rooms_utilized?: number;
  invigilators_assigned?: number;
  allocation_warnings?: string[];
}

export interface ApiRoomImportSummary {
  total_records: number;
  imported_count: number;
  skipped_count: number;
  errors: string[];
  total_errors?: number;
}

export interface ApiExamImportPreviewItem {
  subject_code: string;
  subject_name: string;
  exam_date: string;
  session: string;
  start_time?: string;
  end_time?: string;
  exam_type?: string;
  exam_subdivision?: string;
  semester?: number;
  department?: string;
  rooms?: string;
  enrolled_students_count: number;
  roll_source?: "roll_numbers" | "branch_sem" | "supply_empty";
  roll_from?: string | null;
  roll_to?: string | null;
  roll_numbers_preview?: string[];
  already_exists?: boolean;
  already_allocated?: boolean;
  allocated_students_count?: number;
}

export interface ApiRoomSuggestionItem {
  id: number;
  room_number: string;
  block: string;
  capacity: number;
}

export interface ApiRoomSuggestion {
  required_seats: number;
  available_capacity: number;
  selected_capacity: number;
  is_sufficient: boolean;
  deficit_seats: number;
  seats_per_bench: number;
  rooms_needed_count: number;
  suggested_rooms: ApiRoomSuggestionItem[];
  suggested_room_numbers: string;
  peak_date?: string;
  peak_session?: string;
  message: string;
}

export interface ApiImportValidationResult {
  valid: boolean;
  total_records: number;
  detected_columns: string[];
  missing_required_columns: string[];
  missing_recommended_columns: string[];
  row_errors: string[];
  total_row_errors?: number;
  warnings: string[];
  accepted_aliases?: Record<string, string[]>;
  sample_rows?: Record<string, string>[];
  total_students_enrolled?: number | null;
  exam_previews?: ApiExamImportPreviewItem[];
  room_suggestion?: ApiRoomSuggestion | null;
}

export interface ApiDutyAssignment {
  id: number;
  exam_id: number;
  room_id: number;
  subject_code: string;
  subject_name: string;
  exam_date: string;
  time_slot: string;
  room_number: string;
  block: string;
  total_students: number;
  present_count: number;
  absent_count: number;
  session?: string;
  exam_type?: string;
  exam_status?: string;
  is_previous?: boolean;
}

export interface ApiExam {
  id: number;
  subject_code: string;
  subject_name: string;
  exam_date: string;
  start_time: string;
  end_time: string;
  session: string;
  academic_year: string;
  semester: number;
  exam_type?: "MID" | "SEM";
  exam_subdivision?: "MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY";
  status: string;
  enrolled_students_count: number;
  allocated_students_count: number;
}

export interface ApiExamEnrolledStudent {
  student_id: number;
  roll_number: string;
  name: string;
  department_id: number;
  department_code: string;
  semester: number;
  section: string;
  academic_year: string;
  email: string;
}

export interface ApiExamEnrollmentUpdateSummary {
  exam_id: number;
  enrolled_count: number;
  added_count: number;
  removed_count: number;
  already_enrolled_count: number;
  not_found_roll_numbers: string[];
}

export interface ApiDutyRosterItem {
  room_id: number;
  room_number: string;
  block: string;
  invigilator_id: number;
  invigilator_name: string;
  faculty_id: string;
  department_code: string;
  total_candidates: number;
  is_alternative_fallback?: boolean;
}

export interface ApiExamLaunchResponse {
  message: string;
  status: string;
  total_students_allocated: number;
  rooms_utilized: number;
  branch_mixing_compliance_percent: number;
  duty_roster: ApiDutyRosterItem[];
  launched_exams?: ApiExam[];
}

export interface ApiRoomRollRangeGroup {
  branch: string;
  section: string;
  year: number;
  from_roll: string;
  to_roll: string;
  count: number;
}

export interface ApiRoomRollRangeItem {
  room_id: number;
  room_number: string;
  block: string;
  total_students: number;
  overall_from_roll: string;
  overall_to_roll: string;
  groups: ApiRoomRollRangeGroup[];
}

export interface ApiRoomRollRangesReport {
  exam_type?: string | null;
  exam_subdivision?: string | null;
  total_rooms: number;
  total_students: number;
  rooms: ApiRoomRollRangeItem[];
}

export interface ApiAnalysisGridSeat {
  seat_number: number;
  roll_number: string;
  name?: string;
  department_code: string;
  subject_code?: string;
}

export interface ApiAnalysisGridBench {
  bench_number: number;
  row_index: number;
  col_index: number;
  seats: ApiAnalysisGridSeat[];
}

export interface ApiAnalysisReport {
  id: number;
  exam_type: "SEM" | "MID" | string;
  exam_subdivision: string;
  exam_id?: number | null;
  subject_code: string;
  subject_name: string;
  exam_date: string;
  session: string;
  start_time: string;
  end_time: string;
  room_id: number;
  room_number: string;
  block: string;
  student_count: number;
  invigilator_name: string;
  invigilator_faculty_id: string;
  department_breakdown: Record<string, number>;
  roll_ranges: string[];
  seating_grid?: ApiAnalysisGridBench[];
  reset_reason: string;
  archived_at: string;
}

export interface ApiSeatStudent {
  student_id: number;
  roll_number: string;
  name: string;
  department_code: string;
  seat_id: number;
  seat_number: number;
  seat_label: string;
  attendance_status?: string;
  subject_code?: string;
  subject_name?: string;
  exam_id?: number;
}

export interface ApiBenchSeating {
  bench_id: number;
  bench_number: number;
  row_index: number;
  col_index: number;
  seat1?: ApiSeatStudent | null;
  seat2?: ApiSeatStudent | null;
  is_mixed_branch: boolean;
  is_sem_single_seater?: boolean;
}

export interface ApiRoomSeatingMatrix {
  room_id: number;
  room_number: string;
  block: string;
  capacity: number;
  exam_type?: "MID" | "SEM";
  exam_subdivision?: "MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY";
  seats_per_bench?: number;
  allocated_count: number;
  benches_count: number;
  benches: ApiBenchSeating[];
  department_breakdown: Record<string, number>;
  mixing_compliance_percent: number;
  arrangement_direction?: string;
}

export interface ApiStudentDeskSlip {
  student_id: number;
  roll_number: string;
  student_name: string;
  department_code: string;
  semester: number;
  academic_year: string;
  exam_id: number;
  subject_code: string;
  subject_name: string;
  exam_date: string;
  time_slot: string;
  room_id: number;
  room_number: string;
  block: string;
  floor: number | string;
  bench_number: number;
  seat_number: number;
  seat_label: string;
  exam_type?: "MID" | "SEM";
  exam_subdivision?: "MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY";
  partner_department?: string | null;
  partner_subject_code?: string | null;
  partner_subject_name?: string | null;
  qr_payload: string;
  total_benches?: number;
  row_index?: number;
  col_index?: number;
}

export interface ApiDoorNoticeStudent {
  seat_number: number;
  bench_number: number;
  roll_number: string;
  name: string;
  department: string;
  subject_code?: string;
}

export interface ApiDoorNoticeReport {
  institution_name: string;
  exam_title: string;
  subject_code: string;
  subject_name: string;
  exam_date: string;
  exam_type?: "MID" | "SEM";
  exam_subdivision?: "MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY";
  time_slot: string;
  room_number: string;
  block: string;
  total_candidates: number;
  benches_used: number;
  students: ApiDoorNoticeStudent[];
  chief_superintendent_signature: string;
  question_paper_breakdown?: Record<string, number>;
}

export interface ApiAllocationSummary {
  total_students_allocated: number;
  total_active_exams: number;
  total_rooms_utilized: number;
  total_rooms_available: number;
  branch_mixing_compliance_percent: number;
  room_occupancy?: Record<number, number>;
}

export interface ApiAllocationRunSummary {
  exam_id: number;
  subject_code: string;
  exam_type?: "MID" | "SEM";
  exam_subdivision?: "MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY";
  seats_per_bench?: number;
  total_students_allocated: number;
  rooms_allocated_count?: number;
  rooms_utilized?: number;
  branch_mixing_compliance_percent: number;
  overflow_students_count?: number;
  arrangement_direction?: string;
  question_paper_breakdown?: Record<string, number>;
  warnings?: string[];
}

const METADATA_CACHE_TTL_MS = 45_000;
const METADATA_STALE_TTL_MS = 300_000;
const SLOW_REQUEST_THRESHOLD_MS = 3500;

interface CacheEntry<T> {
  data: T;
  freshUntil: number;
  staleUntil: number;
}

const metadataCache = new Map<string, CacheEntry<unknown>>();
const inflightRequests = new Map<string, Promise<unknown>>();
const cacheVersions = new Map<string, number>();
const MAX_CACHE_ENTRIES = 256;

function getCachePrefix(key: string): string {
  const idx = key.indexOf(":");
  if (idx === -1) return key;
  const second = key.indexOf(":", idx + 1);
  return second === -1 ? key : key.slice(0, second);
}

export function isAbortError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "name" in err &&
    (err as { name?: unknown }).name === "AbortError"
  );
}

function getCacheVersion(key: string): number {
  const firstColon = key.indexOf(":");
  const topPrefix = firstColon === -1 ? key : key.slice(0, firstColon);
  const twoSegPrefix = getCachePrefix(key);
  return (
    (cacheVersions.get(topPrefix) ?? 0) +
    (twoSegPrefix !== topPrefix ? (cacheVersions.get(twoSegPrefix) ?? 0) : 0) +
    (key !== twoSegPrefix && key !== topPrefix ? (cacheVersions.get(key) ?? 0) : 0)
  );
}

function cachedGet<T>(
  key: string,
  fetcher: () => Promise<T>,
  ttlMs = METADATA_CACHE_TTL_MS,
  staleMs = METADATA_STALE_TTL_MS
): Promise<T> {
  const now = Date.now();
  const cached = metadataCache.get(key);

  const launchFetch = () => {
    const existing = inflightRequests.get(key);
    if (existing) {
      return existing as Promise<T>;
    }
    const versionAtStart = getCacheVersion(key);
    const promise = fetcher()
      .then((data) => {
        if (getCacheVersion(key) === versionAtStart) {
          const doneAt = Date.now();
          if (metadataCache.has(key)) {
            metadataCache.delete(key);
          } else if (metadataCache.size >= MAX_CACHE_ENTRIES) {
            const oldestKey = metadataCache.keys().next().value;
            if (oldestKey !== undefined) {
              metadataCache.delete(oldestKey);
            }
          }
          metadataCache.set(key, {
            data,
            freshUntil: doneAt + ttlMs,
            staleUntil: doneAt + Math.max(ttlMs, staleMs),
          });
        }
        return data;
      })
      .finally(() => {
        if (inflightRequests.get(key) === promise) {
          inflightRequests.delete(key);
        }
      });
    inflightRequests.set(key, promise);
    return promise;
  };

  if (cached) {
    // Promote hot key in LRU order
    metadataCache.delete(key);
    metadataCache.set(key, cached);
    if (cached.freshUntil > now) {
      return Promise.resolve(cached.data as T);
    }
    if (cached.staleUntil > now) {
      // Stale-While-Revalidate: render instantaneously and refresh silently in background
      void launchFetch().catch(() => undefined);
      return Promise.resolve(cached.data as T);
    }
  }

  return launchFetch();
}

export function invalidateApiCache(...prefixes: string[]) {
  if (prefixes.length === 0) {
    for (const key of metadataCache.keys()) {
      const p = getCachePrefix(key);
      cacheVersions.set(p, (cacheVersions.get(p) ?? 0) + 1);
      cacheVersions.set(key, (cacheVersions.get(key) ?? 0) + 1);
    }
    for (const key of cacheVersions.keys()) {
      cacheVersions.set(key, (cacheVersions.get(key) ?? 0) + 1);
    }
    metadataCache.clear();
    inflightRequests.clear();
    return;
  }

  for (const prefix of prefixes) {
    const normalized = prefix.endsWith(":") ? prefix.slice(0, -1) : getCachePrefix(prefix);
    cacheVersions.set(normalized, (cacheVersions.get(normalized) ?? 0) + 1);
    cacheVersions.set(prefix, (cacheVersions.get(prefix) ?? 0) + 1);
    for (const key of metadataCache.keys()) {
      if (key === prefix || key.startsWith(prefix)) {
        metadataCache.delete(key);
      }
    }
    for (const key of inflightRequests.keys()) {
      if (key === prefix || key.startsWith(prefix)) {
        inflightRequests.delete(key);
      }
    }
  }
}

let activeSlowRequests = 0;

function emitServerWaking(waking: boolean) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("gkce-server-waking", { detail: { waking } })
  );
}

// TODO(M6): Token is currently persisted in localStorage (accessible to JS/XSS and shared with SSE query auth).
// Migrate to HttpOnly cookies (eliminates JS token exposure and query-param SSE auth) or sessionStorage with short-lived tokens.
export const tokenStorage = {
  get: (): string | null => {
    if (typeof window === "undefined") return null;
    return localStorage.getItem(TOKEN_KEY);
  },
  set: (token: string) => {
    if (typeof window !== "undefined") {
      localStorage.setItem(TOKEN_KEY, token);
    }
  },
  clear: () => {
    if (typeof window !== "undefined") {
      localStorage.removeItem(TOKEN_KEY);
    }
    invalidateApiCache();
  },
};

const TRANSIENT_RETRY_STATUSES = new Set([429, 502, 503, 504]);
const MAX_IDEMPOTENT_RETRIES = 2;

function isIdempotentMethod(method?: string): boolean {
  const m = (method || "GET").toUpperCase();
  return m === "GET" || m === "HEAD";
}

function computeRetryDelayMs(attempt: number, retryAfterHeader: string | null): number {
  if (retryAfterHeader) {
    const parsed = Number(retryAfterHeader);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 10) {
      return parsed * 1000;
    }
  }
  const base = 300 * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * 200);
  return base + jitter;
}

async function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function requestRaw(endpoint: string, options: RequestInit = {}): Promise<Response> {
  const token = tokenStorage.get();
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };

  if (!(options.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const url = `${getApiBaseUrl()}${endpoint}`;
  const canRetry = isIdempotentMethod(options.method) && !options.signal;

  let response!: Response;
  for (let attempt = 0; attempt <= (canRetry ? MAX_IDEMPOTENT_RETRIES : 0); attempt++) {
    let markedSlow = false;
    let slowTimer: ReturnType<typeof setTimeout> | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;

    if (!options.signal && typeof AbortController !== "undefined") {
      controller = new AbortController();
      const isLongOperation =
        options.body instanceof FormData ||
        endpoint.includes("/import") ||
        endpoint.includes("/allocation/");
      timeoutId = setTimeout(() => controller?.abort(), isLongOperation ? 120000 : 30000);
    }

    if (typeof window !== "undefined") {
      slowTimer = setTimeout(() => {
        markedSlow = true;
        activeSlowRequests += 1;
        if (activeSlowRequests === 1) {
          emitServerWaking(true);
        }
      }, SLOW_REQUEST_THRESHOLD_MS);
    }

    let fetchErr: unknown = null;
    try {
      response = await fetch(url, {
        ...options,
        headers,
        signal: options.signal ?? controller?.signal,
      });
    } catch (err) {
      fetchErr = err;
    } finally {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
      if (slowTimer !== undefined) {
        clearTimeout(slowTimer);
      }
      if (markedSlow) {
        activeSlowRequests = Math.max(0, activeSlowRequests - 1);
        if (activeSlowRequests === 0) {
          emitServerWaking(false);
        }
      }
    }

    if (fetchErr) {
      if (canRetry && attempt < MAX_IDEMPOTENT_RETRIES && !(fetchErr instanceof DOMException && fetchErr.name === "AbortError")) {
        await sleepMs(computeRetryDelayMs(attempt, null));
        continue;
      }
      if (fetchErr instanceof DOMException && fetchErr.name === "AbortError") {
        if (options.signal?.aborted) {
          throw fetchErr;
        }
        throw new Error(`Request timed out while contacting ${url}. Please try again.`);
      }
      if (fetchErr instanceof TypeError) {
        const apiBase = getApiBaseUrl();
        throw new Error(
          `Cannot reach the backend server (${apiBase}). Make sure the backend is running and accessible, then try again.`
        );
      }
      throw fetchErr;
    }

    if (canRetry && attempt < MAX_IDEMPOTENT_RETRIES && TRANSIENT_RETRY_STATUSES.has(response.status)) {
      await sleepMs(computeRetryDelayMs(attempt, response.headers.get("retry-after")));
      continue;
    }
    break;
  }

  if (!response.ok) {
    let errorDetail = "An unexpected API error occurred.";
    const contentType = response.headers.get("content-type") || "";

    if (response.status >= 500) {
      errorDetail = "Server error occurred. Please try again later.";
    } else if (contentType.includes("application/json")) {
      try {
        const errJson = await response.json();
        if (typeof errJson?.detail === "string" && errJson.detail.trim()) {
          errorDetail = errJson.detail;
        } else if (Array.isArray(errJson?.detail)) {
          const msgs = errJson.detail
            .map((item: unknown) =>
              item && typeof item === "object" && "msg" in item
                ? String((item as { msg: unknown }).msg)
                : ""
            )
            .filter(Boolean);
          errorDetail = msgs.length > 0 ? msgs.join("; ") : "Validation failed.";
        } else if (typeof errJson?.message === "string" && errJson.message.trim()) {
          errorDetail = errJson.message;
        }
      } catch {
        errorDetail = `Request failed (${response.status}).`;
      }
    } else {
      try {
        const rawText = (await response.text()).trim();
        const looksLikeHtml = /^<(!doctype|html)/i.test(rawText);
        if (rawText && !looksLikeHtml && rawText.length <= 200) {
          errorDetail = rawText;
        } else {
          errorDetail = `Request failed (${response.status}).`;
        }
      } catch {
        errorDetail = `Request failed (${response.status}).`;
      }
    }

    const isAuthExempt =
      endpoint.includes("/auth/login") || endpoint.includes("/auth/change-password");
    if (!isAuthExempt && response.status === 401 && typeof window !== "undefined") {
      tokenStorage.clear();
      localStorage.removeItem(AUTH_SESSION_KEY);
      if (window.location.pathname !== "/login") {
        window.location.replace("/login");
      }
    }

    const error = new Error(errorDetail);
    (error as unknown as { status: number }).status = response.status;
    throw error;
  }

  return response;
}

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const response = await requestRaw(endpoint, options);
  return response.json();
}

async function requestBlob(endpoint: string, options: RequestInit = {}): Promise<Blob> {
  const response = await requestRaw(endpoint, options);
  return response.blob();
}

export const api = {
  auth: {
    login: (identifier: string, password: string): Promise<ApiTokenResponse> =>
      request<ApiTokenResponse>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ identifier, password }),
      }).then((res) => {
        invalidateApiCache();
        return res;
      }),
    logout: (tokenOverride?: string): Promise<void> => {
      const token = tokenOverride ?? tokenStorage.get();
      if (!token) return Promise.resolve();
      return fetch(`${getApiBaseUrl()}/auth/logout`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        keepalive: true,
      })
        .then(() => undefined)
        .catch(() => undefined);
    },
    getMe: (): Promise<ApiUserProfile> =>
      cachedGet("auth:me", () => request<ApiUserProfile>("/auth/me"), 5_000),
    changePassword: (
      currentPassword: string,
      newPassword: string
    ): Promise<{ message: string }> =>
      request<{ message: string }>("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      }),
  },

  notifications: {
    createSseTicket: (): Promise<{ ticket: string; expires_in: number }> =>
      request<{ ticket: string; expires_in: number }>("/notifications/sse-ticket", {
        method: "POST",
      }),
    list: (opts?: { limit?: number; unreadOnly?: boolean }): Promise<ApiNotificationList> => {
      const qs = new URLSearchParams();
      if (opts?.limit) qs.set("limit", String(opts.limit));
      if (opts?.unreadOnly) qs.set("unread_only", "true");
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return request<ApiNotificationList>(`/notifications/${suffix}`);
    },
    markRead: (notificationId: number): Promise<{ status: string; id: number }> =>
      request<{ status: string; id: number }>(`/notifications/${notificationId}/read`, {
        method: "POST",
      }),
    markAllRead: (): Promise<{ status: string; updated: number }> =>
      request<{ status: string; updated: number }>("/notifications/read-all", {
        method: "POST",
      }),
  },

  departments: {
    list: (): Promise<ApiDepartment[]> =>
      cachedGet("departments:list", () =>
        request<ApiDepartment[]>("/departments/")
      ),
  },

  students: {
    list: (
      params?: {
        department_id?: number;
        semester?: number;
        search?: string;
        skip?: number;
        limit?: number;
      },
      signal?: AbortSignal
    ): Promise<ApiStudent[]> => {
      const query = new URLSearchParams();
      if (params?.department_id) query.append("department_id", String(params.department_id));
      if (params?.semester) query.append("semester", String(params.semester));
      if (params?.search) query.append("search", params.search);
      if (params?.skip !== undefined) query.append("skip", String(params.skip));
      if (params?.limit !== undefined) query.append("limit", String(params.limit));
      const qs = query.toString();
      if (signal?.aborted) {
        return Promise.reject(new DOMException("The operation was aborted.", "AbortError"));
      }
      return cachedGet(
        `students:list:${qs || "default"}`,
        () => request<ApiStudent[]>(`/students/${qs ? `?${qs}` : ""}`),
        20_000,
        120_000
      );
    },

    create: (data: {
      roll_number: string;
      name: string;
      department_id: number;
      semester?: number;
      section?: string;
      academic_year?: string;
      email: string;
      phone?: string;
      password?: string;
    }): Promise<ApiStudent> =>
      request<ApiStudent>("/students/", {
        method: "POST",
        body: JSON.stringify(data),
      }).then((res) => {
        invalidateApiCache("students:", "exams:", "allocation:");
        return res;
      }),

    update: (
      id: number,
      data: {
        roll_number?: string;
        name?: string;
        department_id?: number;
        department_code?: string;
        semester?: number;
        section?: string;
        academic_year?: string;
        email?: string;
        phone?: string;
      }
    ): Promise<ApiStudent> =>
      request<ApiStudent>(`/students/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }).then((res) => {
        invalidateApiCache("students:", "exams:", "allocation:");
        return res;
      }),

    importCSV: (file: File): Promise<ApiStudentImportSummary> =>
      api.students.importFile(file),

    importFile: (file: File): Promise<ApiStudentImportSummary> => {
      const formData = new FormData();
      formData.append("file", file);
      return request<ApiStudentImportSummary>("/students/import", {
        method: "POST",
        body: formData,
      }).then((res) => {
        invalidateApiCache("students:", "exams:", "allocation:");
        return res;
      });
    },

    validateImportFile: (file: File): Promise<ApiImportValidationResult> => {
      const formData = new FormData();
      formData.append("file", file);
      return request<ApiImportValidationResult>("/students/import/validate", {
        method: "POST",
        body: formData,
      });
    },

    downloadImportTemplate: (format: "csv" | "json" | "xlsx"): Promise<Blob> =>
      requestBlob(`/students/import/template?format=${encodeURIComponent(format)}`),

    downloadCredentialsXlsx: (credentials: ImportedCredential[]): Promise<Blob> =>
      requestBlob("/students/import/credentials-xlsx", {
        method: "POST",
        body: JSON.stringify({ credentials }),
      }),

    exportXlsx: (): Promise<Blob> =>
      requestBlob("/students/export?format=xlsx"),

    delete: (studentId: number): Promise<{ message: string }> =>
      request<{ message: string }>(`/students/${studentId}`, { method: "DELETE" }).then((res) => {
        invalidateApiCache("students:", "exams:", "allocation:");
        return res;
      }),
  },

  rooms: {
    list: (): Promise<ApiRoom[]> =>
      cachedGet("rooms:list", () => request<ApiRoom[]>("/rooms/")),
    getLayout: (roomId: number): Promise<unknown> => request(`/rooms/${roomId}`),
    create: (data: {
      room_number: string;
      block: string;
      floor?: number | string;
      total_benches?: number;
      seats_per_bench?: number;
      status?: string;
    }): Promise<ApiRoom> =>
      request<ApiRoom>("/rooms/", {
        method: "POST",
        body: JSON.stringify(data),
      }).then((res) => {
        invalidateApiCache("rooms:", "allocation:");
        return res;
      }),
    importFile: (file: File): Promise<ApiRoomImportSummary> => {
      const formData = new FormData();
      formData.append("file", file);
      return request<ApiRoomImportSummary>("/rooms/import", {
        method: "POST",
        body: formData,
      }).then((res) => {
        invalidateApiCache("rooms:", "allocation:");
        return res;
      });
    },
    validateImportFile: (file: File): Promise<ApiImportValidationResult> => {
      const formData = new FormData();
      formData.append("file", file);
      return request<ApiImportValidationResult>("/rooms/import/validate", {
        method: "POST",
        body: formData,
      });
    },
    downloadImportTemplate: (format: "csv" | "json" | "xlsx"): Promise<Blob> =>
      requestBlob(`/rooms/import/template?format=${encodeURIComponent(format)}`),
    exportXlsx: (): Promise<Blob> =>
      requestBlob("/rooms/export?format=xlsx"),
    exportFile: (format: "xlsx" | "csv" | "json" = "xlsx"): Promise<Blob> =>
      requestBlob(`/rooms/export?format=${encodeURIComponent(format)}`),
    delete: (roomId: number): Promise<{ message: string }> =>
      request<{ message: string }>(`/rooms/${roomId}`, {
        method: "DELETE",
      }).then((res) => {
        invalidateApiCache("rooms:", "allocation:", "invigilators:");
        return res;
      }),
  },

  invigilators: {
    list: (params?: {
      exam_id?: number;
      exam_date?: string;
      session?: string;
    }): Promise<ApiInvigilator[]> => {
      const qs = new URLSearchParams();
      if (params?.exam_id) qs.set("exam_id", String(params.exam_id));
      if (params?.exam_date) qs.set("exam_date", params.exam_date);
      if (params?.session) qs.set("session", params.session);
      const qStr = qs.toString();
      return cachedGet(
        `invigilators:list:${qStr || "all"}`,
        () => request<ApiInvigilator[]>(`/invigilators/${qStr ? `?${qStr}` : ""}`),
        20_000,
        120_000
      );
    },
    create: (data: {
      faculty_id: string;
      name: string;
      department_id: number;
      designation?: string;
      email: string;
      phone?: string;
      password?: string;
      subjects_handled?: string;
    }): Promise<ApiInvigilator> =>
      request<ApiInvigilator>("/invigilators/", {
        method: "POST",
        body: JSON.stringify(data),
      }).then((res) => {
        invalidateApiCache("invigilators:", "allocation:", "exams:");
        return res;
      }),
    importFile: (file: File): Promise<ApiInvigilatorImportSummary> => {
      const formData = new FormData();
      formData.append("file", file);
      return request<ApiInvigilatorImportSummary>("/invigilators/import", {
        method: "POST",
        body: formData,
      }).then((res) => {
        invalidateApiCache("invigilators:");
        return res;
      });
    },
    validateImportFile: (
      file: File,
      options?: { requireSubjects?: boolean }
    ): Promise<ApiImportValidationResult> => {
      const formData = new FormData();
      formData.append("file", file);
      const qs = options?.requireSubjects ? "?require_subjects=true" : "";
      return request<ApiImportValidationResult>(`/invigilators/import/validate${qs}`, {
        method: "POST",
        body: formData,
      });
    },
    downloadImportTemplate: (format: "csv" | "json" | "xlsx"): Promise<Blob> =>
      requestBlob(`/invigilators/import/template?format=${encodeURIComponent(format)}`),
    downloadCredentialsXlsx: (credentials: ApiInvigilatorCredential[]): Promise<Blob> =>
      requestBlob("/invigilators/import/credentials-xlsx", {
        method: "POST",
        body: JSON.stringify({ credentials }),
      }),
    exportXlsx: (): Promise<Blob> =>
      requestBlob("/invigilators/export?format=xlsx"),
    assign: (data: {
      invigilator_id?: number;
      room_id?: number | null;
      exam_id?: number;
      auto_distribute?: boolean;
      selected_invigilator_ids?: number[];
      selected_room_ids?: number[];
    }): Promise<{
      message: string;
      status?: string;
      invigilator_id?: number | null;
      invigilator_name?: string | null;
      room_id?: number | null;
      room_number?: string | null;
      assignments?: unknown[];
      shortage_count?: number;
      unassigned_rooms?: string[];
      notified_count?: number;
    }> =>
      request<{
        message: string;
        status?: string;
        invigilator_id?: number | null;
        invigilator_name?: string | null;
        room_id?: number | null;
        room_number?: string | null;
        assignments?: unknown[];
        shortage_count?: number;
        unassigned_rooms?: string[];
        notified_count?: number;
      }>("/invigilators/assign", {
        method: "POST",
        body: JSON.stringify(data),
      }).then((res) => {
        invalidateApiCache("invigilators:", "allocation:");
        return res;
      }),
    myDuties: (): Promise<ApiDutyAssignment[]> =>
      request<ApiDutyAssignment[]>("/invigilators/my-duties"),

    delete: (invigilatorId: number): Promise<{ message: string }> =>
      request<{ message: string }>(`/invigilators/${invigilatorId}`, { method: "DELETE" }).then((res) => {
        invalidateApiCache("invigilators:", "allocation:");
        return res;
      }),
  },

  exams: {
    list: (): Promise<ApiExam[]> =>
      cachedGet("exams:list", () => request<ApiExam[]>("/exams/")),
    create: (data: {
      subject_code: string;
      subject_name: string;
      exam_date: string;
      start_time: string;
      end_time: string;
      session?: string;
      academic_year?: string;
      semester?: number;
      exam_type?: "MID" | "SEM";
      exam_subdivision?: "MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY";
      status?: string;
      eligible_department_ids?: number[];
      department_codes?: string[];
      auto_enroll?: boolean;
      student_roll_numbers?: string[];
    }): Promise<ApiExam> =>
      request<ApiExam>("/exams/", {
        method: "POST",
        body: JSON.stringify(data),
      }).then((res) => {
        invalidateApiCache("exams:", "allocation:");
        return res;
      }),
    listStudents: (examId: number): Promise<ApiExamEnrolledStudent[]> =>
      request<ApiExamEnrolledStudent[]>(`/exams/${examId}/students`),
    enrollStudents: (
      examId: number,
      data: { roll_numbers: string[]; replace?: boolean }
    ): Promise<ApiExamEnrollmentUpdateSummary> =>
      request<ApiExamEnrollmentUpdateSummary>(`/exams/${examId}/students`, {
        method: "POST",
        body: JSON.stringify(data),
      }).then((res) => {
        invalidateApiCache("exams:", "allocation:");
        return res;
      }),
    importStudentsFile: (
      examId: number,
      file: File,
      replace = false
    ): Promise<ApiExamEnrollmentUpdateSummary> => {
      const formData = new FormData();
      formData.append("file", file);
      return request<ApiExamEnrollmentUpdateSummary>(
        `/exams/${examId}/students/import?replace=${replace ? "true" : "false"}`,
        {
          method: "POST",
          body: formData,
        }
      ).then((res) => {
        invalidateApiCache("exams:", "allocation:");
        return res;
      });
    },
    downloadStudentsTemplate: (
      examId: number,
      format: "csv" | "json" | "xlsx"
    ): Promise<Blob> =>
      requestBlob(`/exams/${examId}/students/template?format=${encodeURIComponent(format)}`),
    removeStudent: (examId: number, studentId: number): Promise<{ message: string }> =>
      request<{ message: string }>(`/exams/${examId}/students/${studentId}`, {
        method: "DELETE",
      }).then((res) => {
        invalidateApiCache("exams:", "allocation:");
        return res;
      }),
    launch: (data?: {
      exam_id?: number;
      exam_ids?: number[];
      room_ids?: number[];
      department_codes?: string[];
      sections?: string[];
      exam_type?: "MID" | "SEM";
      exam_subdivision?: "MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY";
      strategy?: string;
      arrangement_direction?: string;
      auto_assign_invigilators?: boolean;
      invigilator_id?: number;
      shuffle_students?: boolean;
      copy_seating_from_exam_ids?: number[];
      room_assignments?: Array<{
        room_id: number;
        groups: Array<{
          branch: string;
          year: number;
          section?: string;
          roll_from?: string;
          roll_to?: string;
        }>;
      }>;
    }): Promise<ApiExamLaunchResponse> =>
      request<ApiExamLaunchResponse>("/exams/launch", {
        method: "POST",
        body: JSON.stringify(data || {}),
      }).then((res) => {
        invalidateApiCache("exams:", "invigilators:", "allocation:");
        return res;
      }),
    importFile: (
      file: File,
      options?: { autoAllocate?: boolean; rooms?: string; aiParsed?: boolean }
    ): Promise<ApiExamImportSummary> => {
      const formData = new FormData();
      formData.append("file", file);
      const params = new URLSearchParams();
      if (options?.autoAllocate !== undefined) {
        params.set("auto_allocate", options.autoAllocate ? "true" : "false");
      }
      if (options?.rooms?.trim()) {
        params.set("rooms", options.rooms.trim());
      }
      if (options?.aiParsed) {
        params.set("ai_parsed", "true");
      }
      const qs = params.toString();
      const query = qs ? `?${qs}` : "";
      return request<ApiExamImportSummary>(`/exams/import${query}`, {
        method: "POST",
        body: formData,
      }).then((res) => {
        invalidateApiCache("exams:", "invigilators:", "allocation:");
        return res;
      });
    },
    validateImportFile: (
      file: File,
      options?: { aiParsed?: boolean }
    ): Promise<ApiImportValidationResult> => {
      const formData = new FormData();
      formData.append("file", file);
      const query = options?.aiParsed ? "?ai_parsed=true" : "";
      return request<ApiImportValidationResult>(`/exams/import/validate${query}`, {
        method: "POST",
        body: formData,
      });
    },
    parseWithGemini: (
      file: File,
      apiKey: string
    ): Promise<{
      exams: Record<string, unknown>[];
      count: number;
      model: string;
      detected_format?: string;
      total_students?: number;
      departments?: string[];
      warnings?: string[];
      verified?: boolean;
    }> => {
      const formData = new FormData();
      formData.append("file", file);
      const headers: Record<string, string> = {};
      if (apiKey.trim()) {
        headers["X-Gemini-API-Key"] = apiKey.trim();
      }
      return request<{
        exams: Record<string, unknown>[];
        count: number;
        model: string;
        detected_format?: string;
        total_students?: number;
        departments?: string[];
        warnings?: string[];
        verified?: boolean;
      }>(
        "/exams/import/ai-parse",
        {
          method: "POST",
          body: formData,
          headers,
        }
      );
    },
    downloadImportTemplate: (format: "csv" | "json" | "xlsx"): Promise<Blob> =>
      requestBlob(`/exams/import/template?format=${encodeURIComponent(format)}`),
    exportXlsx: (): Promise<Blob> =>
      requestBlob("/exams/export?format=xlsx"),
    delete: (examId: number): Promise<{ message: string }> =>
      request<{ message: string }>(`/exams/${examId}`, { method: "DELETE" }).then((res) => {
        invalidateApiCache("exams:", "allocation:", "invigilators:");
        return res;
      }),
  },

  allocation: {
    generate: (data: {
      exam_id?: number;
      exam_ids?: number[];
      room_ids?: number[];
      department_codes?: string[];
      sections?: string[];
      exam_type?: "MID" | "SEM";
      exam_subdivision?: "MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY";
      strategy?: string;
      arrangement_direction?: string;
      shuffle_students?: boolean;
      copy_seating_from_exam_ids?: number[];
      room_assignments?: Array<{
        room_id: number;
        groups: Array<{
          branch: string;
          year: number;
          section?: string;
          roll_from?: string;
          roll_to?: string;
        }>;
      }>;
    }): Promise<ApiAllocationRunSummary> =>
      request<ApiAllocationRunSummary>("/allocation/generate", {
        method: "POST",
        body: JSON.stringify(data),
      }).then((res) => {
        invalidateApiCache("exams:", "invigilators:", "allocation:");
        return res;
      }),

    getRoomMatrix: (
      roomId: number,
      examId: number,
      signal?: AbortSignal
    ): Promise<ApiRoomSeatingMatrix> => {
      if (signal?.aborted) {
        return Promise.reject(new DOMException("The operation was aborted.", "AbortError"));
      }
      return cachedGet(
        `allocation:matrix:${roomId}:${examId}`,
        () => request<ApiRoomSeatingMatrix>(`/allocation/room/${roomId}/exam/${examId}`),
        20_000,
        120_000
      );
    },

    getMyDeskSlip: (): Promise<ApiStudentDeskSlip[]> =>
      cachedGet(
        "allocation:deskSlip",
        () => request<ApiStudentDeskSlip[]>("/allocation/student/me"),
        5_000
      ),

    getDoorNotice: (
      roomId: number,
      examId: number,
      signal?: AbortSignal
    ): Promise<ApiDoorNoticeReport> =>
      request<ApiDoorNoticeReport>(
        `/allocation/reports/door-notice/${roomId}/exam/${examId}`,
        { signal }
      ),

    getRoomRanges: (
      params?: { exam_id?: number; exam_date?: string; session?: string },
      signal?: AbortSignal
    ): Promise<ApiRoomRollRangesReport> => {
      if (signal?.aborted) {
        return Promise.reject(new DOMException("The operation was aborted.", "AbortError"));
      }
      const qs = new URLSearchParams();
      if (params?.exam_id !== undefined) qs.set("exam_id", String(params.exam_id));
      if (params?.exam_date) qs.set("exam_date", params.exam_date);
      if (params?.session) qs.set("session", params.session);
      const q = qs.toString();
      return cachedGet(
        `allocation:ranges:${q || "global"}`,
        () =>
          request<ApiRoomRollRangesReport>(
            `/allocation/reports/room-ranges${q ? `?${q}` : ""}`
          ),
        20_000,
        120_000
      );
    },

    getSummary: (
      signal?: AbortSignal,
      params?: { exam_id?: number; exam_date?: string; session?: string }
    ): Promise<ApiAllocationSummary> => {
      if (signal?.aborted) {
        return Promise.reject(new DOMException("The operation was aborted.", "AbortError"));
      }
      const qs = new URLSearchParams();
      if (params?.exam_id) qs.set("exam_id", String(params.exam_id));
      if (params?.exam_date) qs.set("exam_date", params.exam_date);
      if (params?.session) qs.set("session", params.session);
      const qStr = qs.toString();
      return cachedGet(
        `allocation:summary:${qStr || "global"}`,
        () => request<ApiAllocationSummary>(`/allocation/summary${qStr ? `?${qStr}` : ""}`),
        20_000,
        120_000
      );
    },

    reset: (
      params?: number | { examId?: number; examDate?: string; session?: string }
    ): Promise<{ message: string }> => {
      const qs = new URLSearchParams();
      if (typeof params === "number") {
        qs.set("exam_id", String(params));
      } else if (params) {
        if (params.examId) qs.set("exam_id", String(params.examId));
        if (params.examDate) qs.set("exam_date", params.examDate);
        if (params.session) qs.set("session", params.session);
      }
      const qStr = qs.toString();
      return request<{ message: string }>(
        `/allocation/reset${qStr ? `?${qStr}` : ""}`,
        {
          method: "DELETE",
        }
      ).then((res) => {
        invalidateApiCache("exams:", "invigilators:", "allocation:");
        return res;
      });
    },

    resetRoom: (
      roomId: number,
      params?: number | { examId?: number; examDate?: string; session?: string }
    ): Promise<{ message: string; room_id: number }> => {
      const qs = new URLSearchParams();
      if (typeof params === "number") {
        qs.set("exam_id", String(params));
      } else if (params) {
        if (params.examId) qs.set("exam_id", String(params.examId));
        if (params.examDate) qs.set("exam_date", params.examDate);
        if (params.session) qs.set("session", params.session);
      }
      const qStr = qs.toString();
      return request<{ message: string; room_id: number }>(
        `/allocation/reset/room/${roomId}${qStr ? `?${qStr}` : ""}`,
        {
          method: "DELETE",
        }
      ).then((res) => {
        invalidateApiCache("exams:", "invigilators:", "allocation:");
        return res;
      });
    },

    swapSeats: (data: {
      source_seat_id: number;
      target_seat_id: number;
      exam_id: number;
    }): Promise<{ success: boolean; message: string; source_seat_id: number; target_seat_id: number }> =>
      request<{ success: boolean; message: string; source_seat_id: number; target_seat_id: number }>("/allocation/override/swap", {
        method: "POST",
        body: JSON.stringify(data),
      }).then((res) => {
        invalidateApiCache("allocation:", "exams:");
        return res;
      }),
  },

  attendance: {
    mark: (data: {
      exam_id: number;
      student_id: number;
      room_id: number;
      status: "PRESENT" | "ABSENT" | "MALPRACTICE";
    }): Promise<{ success: boolean; student_id: number; status: string; marked_at: string }> =>
      request<{ success: boolean; student_id: number; status: string; marked_at: string }>("/attendance/mark", {
        method: "POST",
        body: JSON.stringify(data),
      }).then((res) => {
        invalidateApiCache("allocation:matrix:");
        return res;
      }),

    getRoomSummary: (examId: number, roomId: number): Promise<unknown> =>
      request(`/attendance/exam/${examId}/room/${roomId}`),
  },

  system: {
    getStatus: (): Promise<{
      database_type: string;
      is_neon: boolean;
      is_connected: boolean;
      latency_ms: number;
      records_summary: Record<string, number>;
    }> => request("/system/status"),
    clearData: (): Promise<{ success: boolean; message: string }> =>
      request<{ success: boolean; message: string }>("/system/clear-data", { method: "POST" }).then((res) => {
        invalidateApiCache();
        return res;
      }),
  },

  analysis: {
    list: (examType: "SEM" | "MID", signal?: AbortSignal): Promise<ApiAnalysisReport[]> => {
      if (signal?.aborted) {
        return Promise.reject(new DOMException("The operation was aborted.", "AbortError"));
      }
      return request<ApiAnalysisReport[]>(`/analysis/?exam_type=${examType}`, { signal });
    },
    archiveExpiredSem: (): Promise<{ archived_rooms_count: number; message: string }> =>
      request<{ archived_rooms_count: number; message: string }>("/analysis/archive-expired-sem", {
        method: "POST",
      }).then((res) => {
        invalidateApiCache("exams:", "allocation:", "invigilators:", "analysis:");
        return res;
      }),
    archiveEnded: (): Promise<{ archived_rooms_count: number; deleted_exams_count: number; message: string }> =>
      request<{ archived_rooms_count: number; deleted_exams_count: number; message: string }>("/analysis/archive-ended", {
        method: "POST",
      }).then((res) => {
        invalidateApiCache("exams:", "allocation:", "invigilators:", "analysis:");
        return res;
      }),
  },
};

export function mapApiMatrixToRoomMatrix(apiM: ApiRoomSeatingMatrix, examId: number): RoomSeatingMatrix {
  const isSem = apiM.exam_type === "SEM";
  return {
    roomId: String(apiM.room_id),
    roomNumber: apiM.room_number,
    block: apiM.block,
    examId: String(examId),
    totalBenches: apiM.benches_count || apiM.benches.length,
    allocatedCount: apiM.allocated_count,
    capacity: apiM.capacity,
    examType: apiM.exam_type || "MID",
    examSubdivision: apiM.exam_subdivision || (isSem ? "REGULAR" : "MID_1"),
    seatsPerBench: apiM.seats_per_bench || (isSem ? 1 : 2),
    arrangementDirection: (apiM.arrangement_direction as "COLUMN_WISE" | "ROW_WISE" | "SNAKE_COLUMN" | "SNAKE_ROW") || "COLUMN_WISE",
    benches: apiM.benches.map((b) => {
      const s1 = b.seat1
        ? {
            id: `alloc-${b.seat1.exam_id || examId}-${b.seat1.student_id}`,
            examId: String(b.seat1.exam_id || examId),
            studentId: String(b.seat1.student_id),
            studentRoll: b.seat1.roll_number,
            studentName: b.seat1.name,
            departmentCode: (b.seat1.department_code || "CSE") as DepartmentCode,
            roomId: String(apiM.room_id),
            roomNumber: apiM.room_number,
            block: apiM.block,
            benchNumber: b.bench_number,
            seatNumber: b.seat1.seat_number,
            seatId: b.seat1.seat_id,
            isPresent: b.seat1.attendance_status !== "ABSENT",
            subjectCode: b.seat1.subject_code,
            subjectName: b.seat1.subject_name,
          }
        : undefined;

      const s2 = b.seat2
        ? {
            id: `alloc-${b.seat2.exam_id || examId}-${b.seat2.student_id}`,
            examId: String(b.seat2.exam_id || examId),
            studentId: String(b.seat2.student_id),
            studentRoll: b.seat2.roll_number,
            studentName: b.seat2.name,
            departmentCode: (b.seat2.department_code || "CSE") as DepartmentCode,
            roomId: String(apiM.room_id),
            roomNumber: apiM.room_number,
            block: apiM.block,
            benchNumber: b.bench_number,
            seatNumber: b.seat2.seat_number,
            seatId: b.seat2.seat_id,
            isPresent: b.seat2.attendance_status !== "ABSENT",
            subjectCode: b.seat2.subject_code,
            subjectName: b.seat2.subject_name,
          }
        : undefined;

      return {
        benchNumber: b.bench_number,
        rowIndex: b.row_index,
        colIndex: b.col_index,
        seat1: s1,
        seat2: s2,
        isMixedBranch: b.is_mixed_branch,
        hasConflict: false,
        isSemSingleSeater: b.is_sem_single_seater ?? isSem,
      };
    }),
  };
}
