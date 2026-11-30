import AppHeader from "../../components/AppHeader";
import BottomNav from "../../components/BottomNav";
import { SkeletonRows } from "../../components/ui";

export default function NewsDetailLoading() {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 pb-32">
      <AppHeader />
      <main className="pg">
        <SkeletonRows rows={4} />
      </main>
      <BottomNav />
    </div>
  );
}
