"use client";

import { useEffect, useState } from "react";
import AppHeader from "../components/AppHeader";
import BottomNav from "../components/BottomNav";
import { NewsFeed } from "../components/NewsFeed";
import { getCurrentUser, getStoredUser, type AuthUser } from "../lib/api";

export default function NewsPage() {
  const [user, setUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setUser(getStoredUser());
    });
    getCurrentUser()
      .then((fresh) => {
        if (!cancelled) setUser(fresh);
      })
      .catch(() => {
        // Keep the cached identity for the offline read-only view.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 pb-32">
      <AppHeader />
      <main className="pg max-w-2xl mx-auto px-3 sm:px-4">
        <NewsFeed user={user} variant="page" />
      </main>
      <BottomNav />
    </div>
  );
}
