export type ArrangementDirectionSetting =
  | "COLUMN_WISE"
  | "ROW_WISE"
  | "SNAKE_COLUMN"
  | "SNAKE_ROW";

export interface SystemCustomizationSettings {
  // Institution & Academic Session
  collegeName: string;
  academicYear: string;
  chiefSuperintendentTitle: string;

  // Room, Bench & Seating Rules
  defaultBenchesPerRoom: number;
  defaultSeatsPerBench: number;
  defaultArrangementDirection: ArrangementDirectionSetting;
  strictBranchMixing: boolean;
  allowSameBranchFallback: boolean;
  strictSessionIsolation: boolean;
  autoPickFreeRooms: boolean;
  autoAssignConflictFreeInvigilators: boolean;

  // Exam Timing & Session Defaults
  defaultSession: "Morning (FN)" | "Afternoon (AN)";
  morningSlotLabel: string;
  afternoonSlotLabel: string;
  bufferTimeMinutes: number;

  // Import & Supply Defaults
  requireUploadPreviewConfirm: boolean;
  requireInvigilatorSubjectsOnImport: boolean;
  maxRollRangeExpansion: number;

  // Reports & Desk Slips
  showQuestionPaperBreakdown: boolean;
  showQrOnDeskSlips: boolean;

  // Future Improvements / Feature Flags
  futureFeatures: {
    smsWhatsappAlerts: boolean;
    qrGateAttendance: boolean;
    utilizationAnalytics: boolean;
    timetableClashDetector: boolean;
    customPdfWatermark: boolean;
  };
}

export const SYSTEM_SETTINGS_STORAGE_KEY = "gkce_system_settings_v1";

export const DEFAULT_SYSTEM_SETTINGS: SystemCustomizationSettings = {
  collegeName: "Gokula Krishna College of Engineering",
  academicYear: "2026-2027 (Fall / Odd)",
  chiefSuperintendentTitle: "Controller of Examinations, GKCE",

  defaultBenchesPerRoom: 24,
  defaultSeatsPerBench: 2,
  defaultArrangementDirection: "COLUMN_WISE",
  strictBranchMixing: true,
  allowSameBranchFallback: true,
  strictSessionIsolation: true,
  autoPickFreeRooms: true,
  autoAssignConflictFreeInvigilators: true,

  defaultSession: "Morning (FN)",
  morningSlotLabel: "09:30 AM - 12:30 PM",
  afternoonSlotLabel: "02:00 PM - 05:00 PM",
  bufferTimeMinutes: 15,

  requireUploadPreviewConfirm: true,
  requireInvigilatorSubjectsOnImport: true,
  maxRollRangeExpansion: 500,

  showQuestionPaperBreakdown: true,
  showQrOnDeskSlips: true,

  futureFeatures: {
    smsWhatsappAlerts: false,
    qrGateAttendance: true,
    utilizationAnalytics: false,
    timetableClashDetector: true,
    customPdfWatermark: false,
  },
};

export function loadSystemSettings(): SystemCustomizationSettings {
  if (typeof window === "undefined") return DEFAULT_SYSTEM_SETTINGS;
  try {
    const raw = window.localStorage.getItem(SYSTEM_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SYSTEM_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<SystemCustomizationSettings>;
    return {
      ...DEFAULT_SYSTEM_SETTINGS,
      ...parsed,
      futureFeatures: {
        ...DEFAULT_SYSTEM_SETTINGS.futureFeatures,
        ...(parsed.futureFeatures || {}),
      },
    };
  } catch {
    return DEFAULT_SYSTEM_SETTINGS;
  }
}

export function saveSystemSettings(next: SystemCustomizationSettings): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(SYSTEM_SETTINGS_STORAGE_KEY, JSON.stringify(next));
}

export function resetSystemSettings(): SystemCustomizationSettings {
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(SYSTEM_SETTINGS_STORAGE_KEY);
  }
  return DEFAULT_SYSTEM_SETTINGS;
}
