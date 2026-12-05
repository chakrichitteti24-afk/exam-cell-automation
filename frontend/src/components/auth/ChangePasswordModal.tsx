"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, Eye, EyeOff, KeyRound, Lock, ShieldCheck, X } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/components/ui/ToastProvider";

interface ChangePasswordModalProps {
  open: boolean;
  onClose: () => void;
}

export function ChangePasswordModal({ open, onClose }: ChangePasswordModalProps) {
  const router = useRouter();
  const { logout } = useAuth();
  const { toast } = useToast();

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, isSubmitting, onClose]);

  if (!open) return null;

  const checks = [
    { label: "At least 8 characters", ok: newPassword.length >= 8 },
    { label: "Uppercase letter (A-Z)", ok: /[A-Z]/.test(newPassword) },
    { label: "Lowercase letter (a-z)", ok: /[a-z]/.test(newPassword) },
    { label: "Digit (0-9)", ok: /\d/.test(newPassword) },
    { label: "Special character (!@#$...)", ok: /[^A-Za-z0-9\s]/.test(newPassword) },
  ];
  const allChecksPassed = checks.every((c) => c.ok);
  const passwordsMatch = newPassword.length > 0 && newPassword === confirmPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage("");

    if (!currentPassword) {
      setErrorMessage("Please enter your current password.");
      return;
    }
    if (!allChecksPassed) {
      setErrorMessage("New password does not meet the ISO 27001 complexity requirements.");
      return;
    }
    if (!passwordsMatch) {
      setErrorMessage("New password and confirmation do not match.");
      return;
    }

    setIsSubmitting(true);
    try {
      await api.auth.changePassword(currentPassword, newPassword);
      toast({
        title: "Password updated",
        description: "Please sign in with your new ROOT password.",
        variant: "success",
      });
      onClose();
      logout();
      router.replace("/login");
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to update password.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="root-change-pw-title"
      onClick={() => !isSubmitting && onClose()}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-[#2E333D] bg-[#1A1D24] p-6 shadow-2xl space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#232730] border border-[#3F4756] text-[#D4B483]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 id="root-change-pw-title" className="text-sm font-bold text-[#F3F4F6]">
                Change ROOT Password
              </h2>
              <p className="text-[11px] text-[#9CA3AF]">
                Updating revokes all active sessions immediately.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close change password dialog"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-[#9CA3AF] hover:bg-[#232730] hover:text-[#F3F4F6] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4B483]/60"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {errorMessage && (
          <div
            role="alert"
            aria-live="polite"
            className="p-3 rounded-xl border border-[#7F1D1D] bg-[#2D1A1E] text-[#F87171] flex items-center gap-2 text-xs"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span className="font-medium">{errorMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div>
            <label htmlFor="root-current-password" className="font-semibold block mb-1.5 text-[#9CA3AF]">
              Current Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
              <input
                id="root-current-password"
                type={showCurrent ? "text" : "password"}
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter current ROOT password"
                className="w-full pl-10 pr-11 py-2.5 rounded-xl bg-[#15171C] border border-[#2E333D] text-[#F3F4F6] placeholder-[#6B7280] font-medium focus:outline-none focus:border-[#D4B483] focus-visible:ring-2 focus-visible:ring-[#D4B483]/50 transition"
              />
              <button
                type="button"
                onClick={() => setShowCurrent((v) => !v)}
                aria-label={showCurrent ? "Hide current password" : "Show current password"}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-lg text-[#9CA3AF] hover:text-[#F3F4F6] transition"
              >
                {showCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="root-new-password" className="font-semibold block mb-1.5 text-[#9CA3AF]">
              New Password
            </label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
              <input
                id="root-new-password"
                type={showNew ? "text" : "password"}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Create a strong password"
                className="w-full pl-10 pr-11 py-2.5 rounded-xl bg-[#15171C] border border-[#2E333D] text-[#F3F4F6] placeholder-[#6B7280] font-medium focus:outline-none focus:border-[#D4B483] focus-visible:ring-2 focus-visible:ring-[#D4B483]/50 transition"
              />
              <button
                type="button"
                onClick={() => setShowNew((v) => !v)}
                aria-label={showNew ? "Hide new password" : "Show new password"}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-lg text-[#9CA3AF] hover:text-[#F3F4F6] transition"
              >
                {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>

            <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {checks.map((check) => (
                <div
                  key={check.label}
                  className={`flex items-center gap-1.5 text-[11px] ${
                    check.ok ? "text-[#86EFAC]" : "text-[#6B7280]"
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{check.label}</span>
                </div>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="root-confirm-password" className="font-semibold block mb-1.5 text-[#9CA3AF]">
              Confirm New Password
            </label>
            <input
              id="root-confirm-password"
              type={showNew ? "text" : "password"}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#15171C] border border-[#2E333D] text-[#F3F4F6] placeholder-[#6B7280] font-medium focus:outline-none focus:border-[#D4B483] focus-visible:ring-2 focus-visible:ring-[#D4B483]/50 transition"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2.5 rounded-xl border border-[#2E333D] bg-[#15171C] hover:bg-[#232730] text-[#9CA3AF] hover:text-[#F3F4F6] font-semibold transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !allChecksPassed || !passwordsMatch}
              className="apple-btn-primary px-4 py-2.5 font-bold disabled:opacity-50"
            >
              {isSubmitting ? "Updating..." : "Update Password"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
