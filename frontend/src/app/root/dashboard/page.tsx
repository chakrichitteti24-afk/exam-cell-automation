"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, BookOpenCheck, GraduationCap } from "lucide-react";

export default function RootDashboardPage() {
  return (
    <div className="min-h-[calc(100vh-10rem)] bg-white flex flex-col items-center justify-center px-4 py-10 animate-fade-in">
      <div className="w-full max-w-3xl mx-auto text-center space-y-8">
        <div className="space-y-2.5">
          <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
            Exam Cell Dashboard
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Select Examination Type
          </h1>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Choose Mid or Sem to open seating allocation and manage your exam session.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <Link
            href="/root/allocation?type=MID"
            className="group relative flex flex-col items-start justify-between p-7 sm:p-8 rounded-2xl bg-white border-2 border-slate-200 hover:border-amber-500 hover:shadow-xl hover:shadow-amber-500/10 transition-all duration-200 text-left active:scale-[0.99]"
          >
            <div className="w-full flex items-center justify-between mb-6">
              <div className="h-14 w-14 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center group-hover:bg-amber-500 group-hover:text-white group-hover:border-amber-500 transition-colors">
                <BookOpenCheck className="h-7 w-7" />
              </div>
              <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700 border border-amber-200">
                2 / Bench
              </span>
            </div>

            <div className="space-y-1.5 mb-6">
              <h2 className="text-xl sm:text-2xl font-bold text-slate-900">
                Mid
              </h2>
              <p className="text-sm text-slate-500">
                Mid-1 &amp; Mid-2 internal examinations
              </p>
            </div>

            <div className="inline-flex items-center gap-2 text-sm font-semibold text-amber-700 group-hover:translate-x-1 transition-transform">
              <span>Open Mid Exam</span>
              <ArrowRight className="h-4 w-4" />
            </div>
          </Link>

          <Link
            href="/root/allocation?type=SEM"
            className="group relative flex flex-col items-start justify-between p-7 sm:p-8 rounded-2xl bg-white border-2 border-slate-200 hover:border-indigo-500 hover:shadow-xl hover:shadow-indigo-500/10 transition-all duration-200 text-left active:scale-[0.99]"
          >
            <div className="w-full flex items-center justify-between mb-6">
              <div className="h-14 w-14 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center group-hover:bg-indigo-600 group-hover:text-white group-hover:border-indigo-600 transition-colors">
                <GraduationCap className="h-7 w-7" />
              </div>
              <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200">
                1 / Bench
              </span>
            </div>

            <div className="space-y-1.5 mb-6">
              <h2 className="text-xl sm:text-2xl font-bold text-slate-900">
                Sem
              </h2>
              <p className="text-sm text-slate-500">
                Regular &amp; Supplementary semester exams
              </p>
            </div>

            <div className="inline-flex items-center gap-2 text-sm font-semibold text-indigo-700 group-hover:translate-x-1 transition-transform">
              <span>Open Sem Exam</span>
              <ArrowRight className="h-4 w-4" />
            </div>
          </Link>
        </div>
      </div>
    </div>
  );
}
