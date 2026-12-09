"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  History,
  Loader2,
  Maximize2,
  Minimize2,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import {
  api,
  ApiAssistantActionPreview,
  ApiAssistantDataSection,
  ApiAssistantHealthResponse,
  ApiAuditLog,
} from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";

interface ChatItem {
  id: string;
  role: "user" | "assistant";
  content: string;
  intent?: string;
  engineMode?: string;
  sections?: ApiAssistantDataSection[];
  pendingAction?: ApiAssistantActionPreview | null;
  actionExecuted?: boolean;
  suggestedCommands?: string[];
  isError?: boolean;
  timestamp: string;
}

const QUICK_COMMANDS = [
  "Assign 3rd year CSE section A and B and ECE A section, rooms and invigilators.",
  "Schedule MID-1 exam CS501 DBMS for CSE section A, B in Room 101, 102.",
  "What is today's examination?",
  "Allocate all students to available rooms automatically.",
  "Assign invigilators to all examination rooms.",
  "Show me Room 101 details.",
];

const INITIAL_MESSAGE: ChatItem = {
  id: "welcome-msg",
  role: "assistant",
  content:
    "Welcome to the GKCE Exam Cell AI Assistant. You can type natural commands like 'Assign 3rd year CSE section A and B and ECE A section, rooms and invigilators' or schedule specific MID/SEM exams, inspect today's examinations, and manage invigilators. All database changes require your confirmation before saving.",
  suggestedCommands: QUICK_COMMANDS,
  timestamp: "",
};

interface ChatMessageItemProps {
  msg: ChatItem;
  isSending: boolean;
  confirmingId: string | null;
  onConfirmProposal: (proposalId: string, confirm: boolean) => void;
  onSendCommand: (command: string) => void;
  onNavigate: (href: string) => void;
}

const DEEP_LINK_REGEX = /\b(?:Room|Hall)\s+([A-Za-z0-9-]+)\b|(?<![0-9A-Za-z-])([A-Z]{2,4}\d{3}[A-Z]?)\b/g;

function renderInteractiveText(
  text: string,
  onNavigate: (href: string) => void,
  columnHint?: string
): React.ReactNode {
  const trimmed = text.trim();
  if (!trimmed || trimmed === "-") return text;

  if (
    columnHint &&
    /^(room|hall|room\s*number)$/i.test(columnHint.trim()) &&
    /^[A-Za-z0-9-]{1,12}$/.test(trimmed)
  ) {
    return (
      <button
        type="button"
        onClick={() => onNavigate(`/root/allocation?roomNumber=${encodeURIComponent(trimmed)}`)}
        title={`Open Room ${trimmed} in Seating Allocation`}
        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#232730] hover:bg-[#2E3442] text-[#D4B483] border border-[#D4B483]/40 hover:border-[#D4B483] font-mono text-[11px] font-semibold transition cursor-pointer"
      >
        <span>{trimmed}</span>
        <ArrowUpRight className="h-3 w-3 shrink-0" />
      </button>
    );
  }

  DEEP_LINK_REGEX.lastIndex = 0;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = DEEP_LINK_REGEX.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const fullMatch = match[0];
    const roomNum = match[1];
    const examCode = match[2];

    if (roomNum) {
      nodes.push(
        <button
          key={`rm-${match.index}-${roomNum}`}
          type="button"
          onClick={() =>
            onNavigate(`/root/allocation?roomNumber=${encodeURIComponent(roomNum)}`)
          }
          title={`Open Room ${roomNum} in Seating Allocation`}
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 mx-0.5 rounded-md bg-[#232730] hover:bg-[#2E3442] text-[#D4B483] border border-[#D4B483]/40 hover:border-[#D4B483] font-mono text-[11px] font-semibold transition cursor-pointer align-baseline"
        >
          <span>{fullMatch}</span>
          <ArrowUpRight className="h-3 w-3 shrink-0" />
        </button>
      );
    } else if (examCode) {
      nodes.push(
        <button
          key={`ex-${match.index}-${examCode}`}
          type="button"
          onClick={() => onNavigate("/root/reports")}
          title={`View ${examCode} in Exam Reports`}
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 mx-0.5 rounded-md bg-[#1E293B] hover:bg-[#283548] text-[#93C5FD] border border-[#475569] hover:border-[#93C5FD] font-mono text-[11px] font-semibold transition cursor-pointer align-baseline"
        >
          <span>{examCode}</span>
          <ArrowUpRight className="h-3 w-3 shrink-0" />
        </button>
      );
    }
    lastIndex = match.index + fullMatch.length;
  }

  if (nodes.length === 0) return text;
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

const ChatMessageItem = React.memo(function ChatMessageItem({
  msg,
  isSending,
  confirmingId,
  onConfirmProposal,
  onSendCommand,
  onNavigate,
}: ChatMessageItemProps) {
  const isConfirmingThis =
    Boolean(msg.pendingAction) && confirmingId === msg.pendingAction?.proposal_id;
  const isAssistant = msg.role === "assistant";

  return (
    <div
      className={cn(
        "flex flex-col gap-2",
        msg.role === "user" ? "items-end" : "items-start"
      )}
    >
      <div
        className={cn(
          "rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed max-w-[92%]",
          msg.role === "user"
            ? "bg-[#D4B483] text-[#111318] font-semibold rounded-br-sm"
            : msg.isError
            ? "bg-[#2D1A1E] text-[#FDA4AF] border border-[#7F1D1D] rounded-bl-sm"
            : "bg-[#1A1D24] text-[#F3F4F6] border border-[#2E333D] rounded-bl-sm w-full"
        )}
      >
        <p className="whitespace-pre-wrap">
          {isAssistant ? renderInteractiveText(msg.content, onNavigate) : msg.content}
        </p>

        {/* Structured Data Sections */}
        {msg.sections && msg.sections.length > 0 && (
          <div className="mt-3 space-y-3">
            {msg.sections.map((sec, sIdx) => (
              <div
                key={sIdx}
                className="rounded-xl bg-[#111318] border border-[#2E333D] overflow-hidden"
              >
                <div className="px-3 py-2 bg-[#15171C] border-b border-[#2E333D] text-[11px] font-bold text-[#D4B483]">
                  {isAssistant ? renderInteractiveText(sec.title, onNavigate) : sec.title}
                </div>

                {sec.kind === "key_value" && sec.items && (
                  <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {sec.items.map((item, iIdx) => (
                      <div
                        key={iIdx}
                        className="p-2 rounded-lg bg-[#1A1D24] border border-[#2E333D]/70"
                      >
                        <div className="text-[10px] uppercase tracking-wider text-[#9CA3AF] font-semibold">
                          {item.label}
                        </div>
                        <div className="text-xs font-semibold text-[#F3F4F6] mt-0.5 break-words">
                          {isAssistant ? renderInteractiveText(item.value, onNavigate) : item.value}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {sec.kind === "alert" && sec.items && (
                  <div className="p-3 space-y-1.5">
                    {sec.items.map((item, iIdx) => (
                      <div
                        key={iIdx}
                        className="flex items-start gap-2 text-xs text-[#FDA4AF]"
                      >
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>
                          <strong>{item.label}:</strong>{" "}
                          {isAssistant ? renderInteractiveText(item.value, onNavigate) : item.value}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {sec.kind === "table" &&
                  sec.columns &&
                  sec.rows &&
                  sec.rows.length > 0 && (
                    <div className="overflow-x-auto max-h-60">
                      <table className="w-full text-left border-collapse text-[11px]">
                        <thead className="bg-[#1A1D24] sticky top-0 z-10 border-b border-[#2E333D]">
                          <tr>
                            {sec.columns.map((col) => (
                              <th
                                key={col}
                                className="px-2.5 py-2 font-bold text-[#9CA3AF] whitespace-nowrap"
                              >
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#2E333D]/60">
                          {sec.rows.map((row, rIdx) => (
                            <tr
                              key={rIdx}
                              className="hover:bg-[#1A1D24]/70"
                            >
                              {sec.columns!.map((col) => {
                                const cellStr = String(row[col] ?? "-");
                                return (
                                  <td
                                    key={col}
                                    className="px-2.5 py-1.5 text-[#E5E7EB] whitespace-nowrap"
                                  >
                                    {isAssistant
                                      ? renderInteractiveText(cellStr, onNavigate, col)
                                      : cellStr}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
              </div>
            ))}
          </div>
        )}

        {/* Pending Action Confirmation Card */}
        {msg.pendingAction && (
          <div className="mt-3 p-3 rounded-xl bg-[#15171C] border border-[#6B5335] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-xs text-[#FCD34D] min-w-0">
                {msg.pendingAction.title}
              </span>
              <span
                className={cn(
                  "px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 whitespace-nowrap",
                  msg.pendingAction.status === "CONFIRMED"
                    ? "bg-[#1C2D27] text-[#86EFAC] border-[#3B5E52]"
                    : msg.pendingAction.status === "CANCELLED"
                    ? "bg-[#232730] text-[#9CA3AF] border-[#3F4756]"
                    : "bg-[#2E261B] text-[#FCD34D] border-[#6B5335]"
                )}
              >
                {msg.pendingAction.status}
              </span>
            </div>
            <p className="text-[11px] text-[#D1D5DB]">
              {msg.pendingAction.summary}
            </p>

            {msg.pendingAction.warnings.length > 0 && (
              <div className="space-y-1">
                {msg.pendingAction.warnings.map((w, wIdx) => (
                  <div
                    key={wIdx}
                    className="flex items-start gap-1.5 text-[11px] text-[#FCD34D] bg-[#2E261B]/60 p-2 rounded-lg border border-[#6B5335]/60"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {msg.pendingAction.conflicts.length > 0 && (
              <div className="space-y-1">
                {msg.pendingAction.conflicts.map((c, cIdx) => (
                  <div
                    key={cIdx}
                    className="flex items-start gap-1.5 text-[11px] text-[#FDA4AF] bg-[#2D1A1E] p-2 rounded-lg border border-[#7F1D1D]"
                  >
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>{c}</span>
                  </div>
                ))}
              </div>
            )}

            {msg.pendingAction.status === "PENDING" && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={!msg.pendingAction.can_confirm || isConfirmingThis}
                  onClick={() =>
                    onConfirmProposal(msg.pendingAction!.proposal_id, true)
                  }
                  className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#1C2D27] hover:bg-[#243831] text-[#86EFAC] border border-[#3B5E52] text-xs font-bold transition disabled:opacity-45 whitespace-nowrap"
                >
                  {isConfirmingThis ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>Confirm &amp; Save</span>
                </button>
                <button
                  type="button"
                  disabled={isConfirmingThis}
                  onClick={() =>
                    onConfirmProposal(msg.pendingAction!.proposal_id, false)
                  }
                  className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#232730] hover:bg-[#2D1A1E] text-[#9CA3AF] hover:text-[#FDA4AF] border border-[#3F4756] hover:border-[#7F1D1D] text-xs font-semibold transition disabled:opacity-45 whitespace-nowrap"
                >
                  <XCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>Cancel</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Contextual Follow-up Chips */}
        {msg.suggestedCommands &&
          msg.suggestedCommands.length > 0 &&
          msg.id !== "welcome-msg" && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {msg.suggestedCommands.map((sc) => (
                <button
                  key={sc}
                  type="button"
                  disabled={isSending}
                  onClick={() => onSendCommand(sc)}
                  className="px-2 py-1 rounded-lg bg-[#232730] hover:bg-[#2C323E] border border-[#3F4756] text-[10px] font-medium text-[#D4B483] transition"
                >
                  {sc}
                </button>
              ))}
            </div>
          )}
      </div>
      {msg.timestamp && (
        <span className="text-[10px] text-[#6B7280] px-1">
          {msg.timestamp}
        </span>
      )}
    </div>
  );
});

export function AdminAssistantChatbot() {
  const router = useRouter();
  const { role, isAuthenticated } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isSwapActive, setIsSwapActive] = useState(false);
  const [showAuditLogs, setShowAuditLogs] = useState(false);
  const [auditLogs, setAuditLogs] = useState<ApiAuditLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const [messages, setMessages] = useState<ChatItem[]>([INITIAL_MESSAGE]);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [health, setHealth] = useState<ApiAssistantHealthResponse | null>(null);
  const [serviceUnavailable, setServiceUnavailable] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onOpen = () => setIsOpen(true);
    const onSwapMode = (e: Event) => {
      const detail = (e as CustomEvent<{ active?: boolean }>).detail;
      setIsSwapActive(Boolean(detail?.active));
    };
    window.addEventListener("gkce-open-assistant", onOpen);
    window.addEventListener("gkce-swap-mode", onSwapMode);
    return () => {
      window.removeEventListener("gkce-open-assistant", onOpen);
      window.removeEventListener("gkce-swap-mode", onSwapMode);
    };
  }, []);

  useEffect(() => {
    if (!isOpen || !isAuthenticated || role !== "ROOT") return;
    if (health && !serviceUnavailable) return;
    let cancelled = false;
    api.assistant
      .health()
      .then((res) => {
        if (!cancelled) {
          setHealth(res);
          setServiceUnavailable(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setServiceUnavailable(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, isAuthenticated, role, health, serviceUnavailable]);

  useEffect(() => {
    if (isOpen) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isOpen, isSending]);

  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => inputRef.current?.focus(), 120);
    return () => clearTimeout(timer);
  }, [isOpen]);

  const handleSendRef = useRef<(overrideText?: string) => Promise<void>>(async () => {});
  const handleConfirmRef = useRef<(proposalId: string, confirm: boolean) => Promise<void>>(async () => {});

  const handleSendCommand = useCallback((cmd: string) => {
    void handleSendRef.current(cmd);
  }, []);

  const handleConfirmCommand = useCallback((proposalId: string, confirm: boolean) => {
    void handleConfirmRef.current(proposalId, confirm);
  }, []);

  const handleNavigateDeepLink = useCallback(
    (href: string) => {
      setIsOpen(false);
      router.push(href);
    },
    [router]
  );

  if (!isAuthenticated || role !== "ROOT") {
    return null;
  }

  const getActivePendingId = (): string | undefined => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const pa = messages[i].pendingAction;
      if (pa && pa.status === "PENDING") {
        return pa.proposal_id;
      }
    }
    return undefined;
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || isSending) return;

    const nowLabel = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

    const userMsg: ChatItem = {
      id: `u-${Date.now()}`,
      role: "user",
      content: text,
      timestamp: nowLabel,
    };

    const historyPayload = messages
      .filter((m) => m.id !== "welcome-msg" && !m.isError)
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.content }));

    const pendingId = getActivePendingId();
    setMessages((prev) => [...prev, userMsg]);
    if (!overrideText) setInput("");
    setIsSending(true);
    setShowAuditLogs(false);

    try {
      const res = await api.assistant.chat({
        message: text,
        history: historyPayload,
        pending_action_id: pendingId,
      });
      setServiceUnavailable(false);

      const botMsg: ChatItem = {
        id: `a-${Date.now()}`,
        role: "assistant",
        content: res.reply,
        intent: res.intent,
        engineMode: res.engine_mode,
        sections: res.sections,
        pendingAction: res.pending_action ?? null,
        actionExecuted: res.action_executed,
        suggestedCommands: res.suggested_commands,
        timestamp: new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
      };

      setMessages((prev) => {
        const updated = pendingId && res.action_executed
          ? prev.map((m) =>
              m.pendingAction?.proposal_id === pendingId
                ? {
                    ...m,
                    pendingAction: { ...m.pendingAction, status: "CONFIRMED" },
                  }
                : m
            )
          : pendingId && res.intent === "CANCEL_ACTION"
          ? prev.map((m) =>
              m.pendingAction?.proposal_id === pendingId
                ? {
                    ...m,
                    pendingAction: { ...m.pendingAction, status: "CANCELLED" },
                  }
                : m
            )
          : prev;
        return [...updated, botMsg];
      });

      if (res.action_executed) {
        window.dispatchEvent(new CustomEvent("gkce-assistant-data-updated"));
      }
    } catch (err: unknown) {
      setServiceUnavailable(true);
      const errText =
        err instanceof Error
          ? err.message
          : "Assistant service is currently unavailable.";
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          content: `Assistant Notice: ${errText}. All regular Exam Administration dashboard controls continue operating normally.`,
          isError: true,
          timestamp: nowLabel,
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const handleConfirmProposal = async (proposalId: string, confirm: boolean) => {
    if (confirmingId) return;
    setConfirmingId(proposalId);
    try {
      const res = await api.assistant.confirm({ proposal_id: proposalId, confirm });
      const newStatus = confirm && res.action_executed ? "CONFIRMED" : confirm ? "PENDING" : "CANCELLED";

      setMessages((prev) => [
        ...prev.map((m) =>
          m.pendingAction?.proposal_id === proposalId
            ? {
                ...m,
                pendingAction: { ...m.pendingAction, status: newStatus },
              }
            : m
        ),
        {
          id: `c-${Date.now()}`,
          role: "assistant",
          content: res.reply,
          intent: res.intent,
          engineMode: res.engine_mode,
          sections: res.sections,
          actionExecuted: res.action_executed,
          suggestedCommands: res.suggested_commands,
          timestamp: new Date().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          }),
        },
      ]);

      if (res.action_executed) {
        window.dispatchEvent(new CustomEvent("gkce-assistant-data-updated"));
      }
    } catch (err: unknown) {
      setMessages((prev) => [
        ...prev,
        {
          id: `cerr-${Date.now()}`,
          role: "assistant",
          content: `Confirmation failed: ${
            err instanceof Error ? err.message : "Unknown error"
          }. No changes were saved.`,
          isError: true,
          timestamp: new Date().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          }),
        },
      ]);
    } finally {
      setConfirmingId(null);
    }
  };

  handleSendRef.current = handleSend;
  handleConfirmRef.current = handleConfirmProposal;

  const handleToggleAuditLogs = async () => {
    const next = !showAuditLogs;
    setShowAuditLogs(next);
    if (next) {
      setLoadingLogs(true);
      try {
        const logs = await api.assistant.auditLogs(25);
        setAuditLogs(logs);
      } catch {
        setAuditLogs([]);
      } finally {
        setLoadingLogs(false);
      }
    }
  };

  const handleClearChat = () => {
    setMessages([INITIAL_MESSAGE]);
    setShowAuditLogs(false);
  };

  return (
    <div className="print:hidden">
      {/* Floating Launch Button (Visible when drawer is closed) */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label="Open Exam Cell AI Assistant"
          className={cn(
            "fixed right-5 z-30 flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-[#1A1D24] hover:bg-[#232730] text-[#F3F4F6] border border-[#D4B483]/50 shadow-2xl shadow-black/60 transition-[transform,background-color,bottom] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] hover:-translate-y-0.5 active:scale-95 group",
            isSwapActive ? "bottom-24" : "bottom-20"
          )}
        >
          <span className="h-8 w-8 rounded-xl bg-[#D4B483] text-[#111318] flex items-center justify-center shadow-xs">
            <Bot className="h-4.5 w-4.5" />
          </span>
          <div className="text-left hidden sm:block">
            <div className="text-xs font-bold text-[#F3F4F6] flex items-center gap-1.5">
              <span>Exam Cell AI</span>
              <span className="h-1.5 w-1.5 rounded-full bg-[#86EFAC] animate-pulse" />
            </div>
            <div className="text-[10px] text-[#9CA3AF]">
              Optional Admin Assistant
            </div>
          </div>
        </button>
      )}

      {/* Slide-Over Drawer */}
      {isOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-xs animate-fade-in">
          <div
            className={cn(
              "h-full w-full bg-[#111318] border-l border-[#2E333D] shadow-2xl flex flex-col animate-drawer-in transition-[max-width] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]",
              isExpanded ? "max-w-3xl" : "max-w-lg"
            )}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-[#2E333D] bg-[#1A1D24]">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-9 w-9 rounded-xl bg-[#D4B483] text-[#111318] flex items-center justify-center shrink-0">
                  <Sparkles className="h-4.5 w-4.5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <h2 className="text-sm font-bold text-[#F3F4F6] truncate">
                      Exam Cell AI Assistant
                    </h2>
                    <span className="px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider bg-[#232730] text-[#D4B483] border border-[#3F4756] shrink-0 whitespace-nowrap">
                      Admin Only
                    </span>
                  </div>
                  <p className="text-[10px] text-[#9CA3AF] truncate">
                    {serviceUnavailable
                      ? "Offline fallback • Main dashboard unaffected"
                      : health?.llm_configured
                      ? `AI Hybrid (${health.llm_provider}) • Confirmation-gated`
                      : "Smart Local NLU • Live DB • Confirmation-gated"}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={handleToggleAuditLogs}
                  title="View Assistant Audit Logs"
                  className={cn(
                    "p-2 rounded-xl text-xs transition",
                    showAuditLogs
                      ? "bg-[#232730] text-[#D4B483] border border-[#3F4756]"
                      : "text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#232730]"
                  )}
                >
                  <History className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsExpanded((prev) => !prev)}
                  title={isExpanded ? "Compact Width" : "Expand Width"}
                  className="hidden sm:inline-flex p-2 rounded-xl text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#232730] transition"
                >
                  {isExpanded ? (
                    <Minimize2 className="h-4 w-4" />
                  ) : (
                    <Maximize2 className="h-4 w-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleClearChat}
                  title="Clear Chat History"
                  className="p-2 rounded-xl text-[#9CA3AF] hover:text-[#FDA4AF] hover:bg-[#2D1A1E] transition"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  title="Close Assistant"
                  aria-label="Close Assistant"
                  className="p-2 rounded-xl text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#232730] transition"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Quick Suggested Commands Ribbon */}
            <div className="px-4 py-2.5 border-b border-[#2E333D] bg-[#15171C] flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {QUICK_COMMANDS.map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  disabled={isSending}
                  onClick={() => handleSend(cmd)}
                  className="shrink-0 px-2.5 py-1 rounded-lg bg-[#1A1D24] hover:bg-[#232730] border border-[#2E333D] hover:border-[#D4B483]/50 text-[11px] font-medium text-[#D1D5DB] hover:text-[#D4B483] transition disabled:opacity-50"
                >
                  {cmd}
                </button>
              ))}
            </div>

            {/* Body: Audit Logs OR Chat Messages */}
            {showAuditLogs ? (
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#D4B483]">
                    Assistant Audit Trail (Latest 25)
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowAuditLogs(false)}
                    className="text-xs text-[#9CA3AF] hover:text-[#F3F4F6]"
                  >
                    Back to Chat
                  </button>
                </div>
                {loadingLogs ? (
                  <div className="flex items-center gap-2 text-xs text-[#9CA3AF] py-6 justify-center">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Loading audit logs...</span>
                  </div>
                ) : auditLogs.length === 0 ? (
                  <p className="text-xs text-[#9CA3AF] py-4">
                    No assistant audit logs recorded yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {auditLogs.map((log) => (
                      <div
                        key={log.id}
                        className="p-3 rounded-xl bg-[#1A1D24] border border-[#2E333D] text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-[#F3F4F6] truncate min-w-0">
                            {log.action}
                          </span>
                          <span
                            className={cn(
                              "px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 whitespace-nowrap",
                              log.status === "SUCCESS"
                                ? "bg-[#1C2D27] text-[#86EFAC] border-[#3B5E52]"
                                : log.status === "CANCELLED"
                                ? "bg-[#232730] text-[#9CA3AF] border-[#3F4756]"
                                : "bg-[#2D1A1E] text-[#FDA4AF] border-[#7F1D1D]"
                            )}
                          >
                            {log.status}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#9CA3AF]">
                          Actor: {log.actor_identifier} •{" "}
                          {new Date(log.created_at).toLocaleString()}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {messages.map((msg) => (
                  <ChatMessageItem
                    key={msg.id}
                    msg={msg}
                    isSending={isSending}
                    confirmingId={confirmingId}
                    onConfirmProposal={handleConfirmCommand}
                    onSendCommand={handleSendCommand}
                    onNavigate={handleNavigateDeepLink}
                  />
                ))}

                {isSending && (
                  <div className="flex items-center gap-2 text-xs text-[#9CA3AF] bg-[#1A1D24] border border-[#2E333D] rounded-2xl px-3.5 py-2.5 w-fit">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#D4B483]" />
                    <span>Querying database &amp; validating...</span>
                  </div>
                )}

                <div ref={bottomRef} />
              </div>
            )}

            {/* Input Footer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSend();
              }}
              className="p-3.5 border-t border-[#2E333D] bg-[#1A1D24] flex items-center gap-2"
            >
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask about today's exams, allocate rooms, manage invigilators..."
                disabled={isSending}
                className="flex-1 bg-[#111318] border border-[#2E333D] focus:border-[#D4B483] rounded-xl px-3.5 py-2.5 text-xs text-[#F3F4F6] placeholder-[#6B7280] focus:outline-none"
              />
              <button
                type="submit"
                disabled={isSending || !input.trim()}
                aria-label="Send message"
                className="apple-btn-primary px-3.5 py-2.5 rounded-xl flex items-center justify-center gap-1.5 text-xs font-bold disabled:opacity-45 shrink-0"
              >
                {isSending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
