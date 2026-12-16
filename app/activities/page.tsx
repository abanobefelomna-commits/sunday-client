"use client";

import { PartyPopper } from "lucide-react";
import AppHeader from "../components/AppHeader";
import BottomNav from "../components/BottomNav";
import ChristmasGames from "../components/ChristmasGames";
import GreetingCardMaker from "../components/GreetingCardMaker";
import { PageHeader } from "../components/ui";
import { useI18n } from "../lib/app-i18n";

export default function ActivitiesPage() {
  const { t } = useI18n();

  return (
    <div className="min-h-screen pb-32">
      <AppHeader />

      <main className="pg">
        <PageHeader
          eyebrow={
            <>
              <PartyPopper className="h-4 w-4" aria-hidden="true" /> {t("activities.eyebrow")}
            </>
          }
          title={t("activities.title")}
          subtitle={t("activities.subtitle")}
        />

        <div className="activities-stack">
          <GreetingCardMaker />
          <ChristmasGames />
        </div>
      </main>

      <BottomNav />
    </div>
  );
}
