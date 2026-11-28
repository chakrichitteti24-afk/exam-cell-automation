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
  UserCheck,
  User,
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
      if (role === "ROOT") router.push("/root/dashboard");
      else if (role === "INVIGILATOR") router.push("/invigilator/dashboard");
      else if (role === "STUDENT") router.push("/student/dashboard");
    }
  }, [isAuthenticated, role, router]);

  const handleLogin = async (idToUse?: string, passToUse?: string) => {
    const finalId = idToUse || identifier;
    const finalPass = passToUse || password;

    if (!finalId.trim()) {
      setErrorMessage("Please enter your institutional email or Roll Number.");
      return;
    }
    if (!finalPass) {
      setErrorMessage("Please enter your password.");
      return;
    }

    setErrorMessage("");
    setIsSubmitting(true);

    const result = await loginWithCredentials(finalId, finalPass);
    setIsSubmitting(false);

    if (!result.success) {
      setErrorMessage(result.error || "Authentication failed. Invalid credentials.");
      return;
    }

    if (result.role === "ROOT") router.push("/root/dashboard");
    else if (result.role === "INVIGILATOR") router.push("/invigilator/dashboard");
    else if (result.role === "STUDENT") router.push("/student/dashboard");
  };

  const handleQuickLogin = (id: string, pass: string) => {
    setIdentifier(id);
    setPassword(pass);
    handleLogin(id, pass);
  };

  return (
    <div className="min-h-screen flex flex-col justify-center items-center px-4 py-8 bg-[#111318] text-[#F3F4F6]">
      <div className="w-full max-w-md space-y-4">
        <div className="p-7 sm:p-9 space-y-6 rounded-2xl bg-[#1A1D24] border border-[#2E333D] shadow-2xl">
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
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-[#232730] border border-[#3F4756] text-[#D4B483]">
                <ShieldCheck className="h-3.5 w-3.5" />
                3-Tier Role-Based Access Control
              </span>
            </div>
          </div>

          {/* Error Message */}
          {errorMessage && (
            <div className="p-3.5 rounded-xl border border-[#7F1D1D] bg-[#2D1A1E] text-[#F87171] flex items-center gap-2.5 text-xs">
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
              <label className="font-semibold block mb-1.5 text-[#9CA3AF]">
                Institutional Email or Student Roll Number
              </label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
                <input
                  type="text"
                  required
                  placeholder="e.g. root@gkce.edu.in or 24F81A0501"
                  value={identifier}
                  onChange={(e) => {
                    setIdentifier(e.target.value);
                    setErrorMessage("");
                  }}
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#15171C] border border-[#2E333D] text-[#F3F4F6] placeholder-[#6B7280] font-medium focus:outline-none focus:border-[#D4B483] transition text-xs"
                />
              </div>
            </div>

            <div>
              <label className="font-semibold block mb-1.5 text-[#9CA3AF]">
                Account Password
              </label>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  placeholder="Enter account password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setErrorMessage("");
                  }}
                  className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-[#15171C] border border-[#2E333D] text-[#F3F4F6] placeholder-[#6B7280] font-medium focus:outline-none focus:border-[#D4B483] transition text-xs"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#F3F4F6] transition"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="apple-btn-primary w-full py-3 px-4 text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-50 tracking-tight"
            >
              {isSubmitting ? (
                <div className="h-4 w-4 animate-spin rounded-full border-2 border-[#111318] border-t-transparent" />
              ) : (
                <>
                  <KeyRound className="h-4 w-4" />
                  <span>Authenticate &amp; Access Dashboard</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </>
              )}
            </button>
          </form>

          {/* Quick Demo Access Pills */}
          <div className="pt-2 border-t border-[#2E333D] space-y-2">
            <span className="text-[10px] uppercase font-bold text-[#9CA3AF] tracking-wider block text-center">
              Quick One-Click Test Logins
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => handleQuickLogin("root@gkce.edu.in", "gkce@1234")}
                className="p-2 rounded-xl bg-[#232730] border border-[#3F4756] hover:border-[#D4B483] text-center transition flex flex-col items-center justify-center gap-1"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[#D4B483]" />
                <span className="font-bold text-[10px] text-[#F3F4F6]">Root Admin</span>
              </button>
              <button
                type="button"
                onClick={() => handleQuickLogin("prof.sharma@gkce.edu.in", "Faculty@123")}
                className="p-2 rounded-xl bg-[#232730] border border-[#3F4756] hover:border-[#D4B483] text-center transition flex flex-col items-center justify-center gap-1"
              >
                <UserCheck className="h-3.5 w-3.5 text-[#86EFAC]" />
                <span className="font-bold text-[10px] text-[#F3F4F6]">Invigilator</span>
              </button>
              <button
                type="button"
                onClick={() => handleQuickLogin("24F81A0501", "gkce@1234")}
                className="p-2 rounded-xl bg-[#232730] border border-[#3F4756] hover:border-[#D4B483] text-center transition flex flex-col items-center justify-center gap-1"
              >
                <User className="h-3.5 w-3.5 text-[#93C5FD]" />
                <span className="font-bold text-[10px] text-[#F3F4F6]">Student</span>
              </button>
            </div>
          </div>

          {/* Footer note */}
          <div className="pt-1 flex items-center justify-center gap-2 text-[10px] text-[#6B7280]">
            <Lock className="h-3 w-3 text-[#D4B483]" />
            <span>Encrypted Session • Zero-Disclosure RBAC Guard</span>
          </div>
        </div>
      </div>
    </div>
  );
}
