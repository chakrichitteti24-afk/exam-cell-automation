"use client";

import React, { createContext, useContext, useState, useEffect } from "react";
import { User, UserRole } from "@/types";
import { api, tokenStorage, ApiTokenResponse, AUTH_SESSION_KEY, TOKEN_KEY } from "@/lib/api";

interface AuthResult {
  success: boolean;
  role?: UserRole;
  error?: string;
  user?: User;
}

interface AuthContextType {
  user: User | null;
  role: UserRole | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  loginWithCredentials: (identifier: string, password: string) => Promise<AuthResult>;
  logout: () => void;
  switchRole: (role: UserRole) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const STORAGE_KEY = AUTH_SESSION_KEY;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function restoreSession() {
      const storedToken = tokenStorage.get();
      const storedUser = localStorage.getItem(STORAGE_KEY);

      if (storedToken) {
        try {
          let parsed: Partial<User> = {};
          if (storedUser) {
            try {
              parsed = JSON.parse(storedUser) as Partial<User>;
            } catch {
              parsed = {};
            }
          }

          // M6: Verify JWT with backend BEFORE hydrating user state to avoid
          // premature optimistic rendering of protected routes with stale/invalid tokens.
          const shouldPrefetchDeskSlip =
            !parsed.metadata?.department && parsed.role === "STUDENT";
          const [me, prefetchedSlips] = await Promise.all([
            api.auth.getMe(),
            shouldPrefetchDeskSlip
              ? api.allocation.getMyDeskSlip().catch(() => [])
              : Promise.resolve([]),
          ]);
          if (cancelled) return;

          let department = me.department ?? parsed.metadata?.department;
          if (!department && me.role === "STUDENT") {
            const slips = shouldPrefetchDeskSlip
              ? prefetchedSlips
              : await api.allocation.getMyDeskSlip().catch(() => []);
            if (Array.isArray(slips) && slips.length > 0 && slips[0].department_code) {
              department = slips[0].department_code;
            }
          }
          if (cancelled) return;

          const verifiedUser: User = {
            id: String(me.id),
            name: me.full_name,
            email: me.email,
            role: me.role,
            metadata: {
              ...parsed.metadata,
              rollNumber:
                me.role === "STUDENT"
                  ? parsed.metadata?.rollNumber || me.username
                  : parsed.metadata?.rollNumber,
              employeeId:
                me.role === "INVIGILATOR"
                  ? parsed.metadata?.employeeId || me.username
                  : parsed.metadata?.employeeId,
              designation:
                me.role === "ROOT"
                  ? parsed.metadata?.designation || "Controller of Examinations"
                  : parsed.metadata?.designation,
              department: department || undefined,
            },
          };

          localStorage.setItem(STORAGE_KEY, JSON.stringify(verifiedUser));
          setUser(verifiedUser);
          setIsLoading(false);
        } catch {
          if (cancelled) return;
          // Token invalid or expired
          console.warn("Session token expired or unreachable, clearing auth.");
          tokenStorage.clear();
          localStorage.removeItem(STORAGE_KEY);
          setUser(null);
          setIsLoading(false);
        }
      } else {
        localStorage.removeItem(STORAGE_KEY);
        setUser(null);
        setIsLoading(false);
      }
    }

    restoreSession();

    const handleStorageChange = (e: StorageEvent) => {
      if ((e.key === TOKEN_KEY || e.key === STORAGE_KEY) && !e.newValue) {
        tokenStorage.clear();
        localStorage.removeItem(STORAGE_KEY);
        setUser(null);
      }
    };
    window.addEventListener("storage", handleStorageChange);

    return () => {
      cancelled = true;
      window.removeEventListener("storage", handleStorageChange);
    };
  }, []);

  const loginWithCredentials = async (
    identifier: string,
    password: string
  ): Promise<AuthResult> => {
    setIsLoading(true);

    try {
      const res: ApiTokenResponse = await api.auth.login(identifier.trim(), password);

      tokenStorage.set(res.access_token);

      let department = res.department ?? undefined;
      if (!department && res.role === "STUDENT") {
        const slips = await api.allocation.getMyDeskSlip().catch(() => []);
        if (Array.isArray(slips) && slips.length > 0 && slips[0].department_code) {
          department = slips[0].department_code;
        }
      }

      const authenticatedUser: User = {
        id: String(res.user_id),
        name: res.full_name,
        email: res.email,
        role: res.role,
        metadata: {
          rollNumber: res.role === "STUDENT" ? res.identifier : undefined,
          employeeId: res.role === "INVIGILATOR" ? res.identifier : undefined,
          designation: res.role === "ROOT" ? "Controller of Examinations" : undefined,
          department,
        },
      };

      setUser(authenticatedUser);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(authenticatedUser));
      setIsLoading(false);

      return {
        success: true,
        role: res.role,
        user: authenticatedUser,
      };
    } catch (err: unknown) {
      setIsLoading(false);
      const errMsg = err instanceof Error ? err.message : "Authentication failed.";
      return {
        success: false,
        error: errMsg,
      };
    }
  };

  const logout = () => {
    const activeToken = tokenStorage.get();
    tokenStorage.clear();
    if (typeof window !== "undefined") {
      localStorage.removeItem(STORAGE_KEY);
      sessionStorage.removeItem("gkce_notif_prompt_dismissed");
    }
    setUser(null);
    if (activeToken) {
      void api.auth.logout(activeToken);
    }
  };

  const switchRole = (_newRole?: UserRole) => {
    // In authentic authentication, role switching requires logging in as an account with that role
    void _newRole;
    logout();
    if (typeof window !== "undefined") {
      window.location.replace("/login");
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        role: user?.role || null,
        isAuthenticated: !!user,
        isLoading,
        loginWithCredentials,
        logout,
        switchRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
