import {
  Baby,
  BarChart3,
  BookMarked,
  BookOpen,
  CalendarCheck,
  ClipboardCheck,
  HeartHandshake,
  LayoutDashboard,
  MessageSquareWarning,
  Newspaper,
  Settings,
  Sparkles,
  TrendingUp,
  User,
  Users,
} from "lucide-react";
import type { NavIconName } from "../lib/navigation";

/** Single icon registry shared by the top account menu and the bottom/side nav. */
export const NAV_ICONS: Record<NavIconName, typeof LayoutDashboard> = {
  dashboard: LayoutDashboard,
  children: Baby,
  attendance: CalendarCheck,
  followUps: HeartHandshake,
  analytics: BarChart3,
  classes: BookOpen,
  servants: Users,
  classProblems: MessageSquareWarning,
  fridayPrep: ClipboardCheck,
  assistant: Sparkles,
  news: Newspaper,
  synaxarium: BookMarked,
  seasonalTheme: Settings,
  promotion: TrendingUp,
  profile: User,
};
