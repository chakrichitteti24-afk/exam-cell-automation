"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  GraduationCap,
  ArrowRight,
  Lock,
  Mail,
  Eye,
  EyeOff,
  AlertCircle,
  KeyRound,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";

export default function LoginPage() {
  const router = useRouter();
  const { role, isAuthenticated, loginWithCredentials } = useAuth();

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    if (isAuthenticated && role) {
      if (role === "ROOT") router.replace("/root/dashboard");
      else if (role === "INVIGILATOR") router.replace("/invigilator/dashboard");
      else if (role === "STUDENT") router.replace("/student/dashboard");
    }
  }, [isAuthenticated, role, router]);

  const handleLogin = async () => {
    if (!identifier.trim()) {
      setErrorMessage("Please enter your institutional email or Roll Number.");
      return;
    }
    if (!password) {
      setErrorMessage("Please enter your password.");
      return;
    }

    setErrorMessage("");
    setIsSubmitting(true);

    const result = await loginWithCredentials(identifier, password);
    setIsSubmitting(false);

    if (!result.success) {
      setErrorMessage(result.error || "Authentication failed. Invalid credentials.");
      return;
    }

    if (result.role === "ROOT") router.replace("/root/dashboard");
    else if (result.role === "INVIGILATOR") router.replace("/invigilator/dashboard");
    else if (result.role === "STUDENT") router.replace("/student/dashboard");
  };

  return (
    <div className="min-h-screen flex flex-col justify-center items-center px-4 py-6 sm:py-8 bg-[#111318] text-[#F3F4F6]">
      <div className="w-full max-w-md space-y-4">
        <div className="p-5 sm:p-9 space-y-5 sm:space-y-6 rounded-2xl bg-[#1A1D24] border border-white/[0.08] shadow-2xl">
          {/* Header */}
          <div className="text-center space-y-3">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-xl bg-[#232730] border border-[#3F4756] text-[#D4B483]">
              <GraduationCap className="h-7 w-7 text-[#D4B483]" />
            </div>

            <div>
              <h1 className="text-base sm:text-lg font-bold uppercase tracking-tight text-[#F3F4F6]">
                Gokula Krishna College of Engineering
              </h1>
              <p className="text-xs font-medium text-[#9CA3AF] mt-0.5">
                Autonomous Examination Cell Portal
              </p>
            </div>

            <div className="pt-0.5">
              <span className="inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-[#232730] border border-white/[0.08] text-[#D4B483] max-w-full sm:whitespace-nowrap">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <span>3-Tier Role-Based Access Control</span>
              </span>
            </div>
          </div>

          {/* Error Message */}
          {errorMessage && (
            <div
              role="alert"
              aria-live="polite"
              className="p-3.5 rounded-xl border border-[#7F1D1D] bg-[#2D1A1E] text-[#F87171] flex items-center gap-2.5 text-xs"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span className="font-medium">{errorMessage}</span>
            </div>
          )}

          {/* Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleLogin();
            }}
            className="space-y-4 text-xs"
          >
            <div>
              <label htmlFor="login-identifier" className="font-semibold block mb-1.5 text-[#9CA3AF]">
                Institutional Email or Student Roll Number
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
                <input
                  id="login-identifier"
                  type="text"
                  required
                  autoComplete="username"
                  placeholder="Enter institutional email or Roll Number"
                  value={identifier}
                  onChange={(e) => {
                    setIdentifier(e.target.value);
                    setErrorMessage("");
                  }}
                  className="w-full min-h-[44px] pl-10 pr-4 py-2.5 rounded-xl bg-[#15171C] border border-white/[0.08] text-[#F3F4F6] placeholder-[#6B7280] font-medium focus:outline-none focus:border-[#D4B483] focus-visible:ring-2 focus-visible:ring-[#D4B483]/50 transition text-sm sm:text-xs"
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-password" className="font-semibold block mb-1.5 text-[#9CA3AF]">
                Account Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
                <input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  placeholder="Enter account password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setErrorMessage("");
                  }}
                  className="w-full min-h-[44px] pl-10 pr-12 py-2.5 rounded-xl bg-[#15171C] border border-white/[0.08] text-[#F3F4F6] placeholder-[#6B7280] font-medium focus:outline-none focus:border-[#D4B483] focus-visible:ring-2 focus-visible:ring-[#D4B483]/50 transition text-sm sm:text-xs"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-xl text-[#9CA3AF] hover:text-[#F3F4F6] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4B483]/50 transition"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="apple-btn-primary w-full min-h-[44px] py-3 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-50 tracking-tight active:scale-[0.98] transition"
            >
              {isSubmitting ? (
                <div className="h-4 w-4 animate-spin rounded-full border-2 border-[#111318] border-t-transparent" />
              ) : (
                <>
                  <KeyRound className="h-4 w-4 shrink-0" />
                  <span>Authenticate &amp; Access Dashboard</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                </>
              )}
            </button>
          </form>

          {/* Footer note */}
          <div className="pt-1 space-y-1.5 text-center">
            <p className="text-[11px] text-[#9CA3AF]">
              Forgot your password? Contact the Exam Cell Administrator.
            </p>
            <div className="flex items-center justify-center gap-2 text-[10px] text-[#6B7280]">
              <Lock className="h-3 w-3 shrink-0 text-[#D4B483]" />
              <span>Encrypted Session • Zero-Disclosure RBAC Guard</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
