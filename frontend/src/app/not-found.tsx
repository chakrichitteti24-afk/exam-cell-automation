import React from "react";
import Link from "next/link";
import { FileQuestion, Home } from "lucide-react";

export default function NotFound() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-white text-slate-900 px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 text-center space-y-5 shadow-2xl">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 border border-slate-300 text-amber-700">
          <FileQuestion className="h-6 w-6" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-base font-bold text-slate-900">Page Not Found</h1>
          <p className="text-xs text-slate-600">
            The requested Exam Cell route does not exist or has been moved.
          </p>
        </div>
        <Link
          href="/"
          className="apple-btn-primary px-4 py-2.5 text-xs font-bold inline-flex items-center gap-1.5"
        >
          <Home className="h-3.5 w-3.5" />
          <span>Return to Portal</span>
        </Link>
      </div>
    </div>
  );
}
