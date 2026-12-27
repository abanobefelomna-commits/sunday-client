import {
  Baby,
  BarChart3,
  BookOpen,
  CalendarCheck,
  ClipboardCheck,
  HeartHandshake,
  CalendarClock,
  LayoutDashboard,
  MessageSquareWarning,
  Newspaper,
  PartyPopper,
  Sparkles,
  TrendingUp,
  User,
  Users,
  UsersRound,
} from "lucide-react";
import type { NavIconName } from "../lib/navigation";

/** Single icon registry shared by the top account menu and the bottom/side nav. */
export const NAV_ICONS: Record<NavIconName, typeof LayoutDashboard> = {
  dashboard: LayoutDashboard,
  children: Baby,
  youth: UsersRound,
  attendance: CalendarCheck,
  followUps: HeartHandshake,
  today: CalendarClock,
  analytics: BarChart3,
  classes: BookOpen,
  servants: Users,
  classProblems: MessageSquareWarning,
  fridayPrep: ClipboardCheck,
  assistant: Sparkles,
  activities: PartyPopper,
  news: Newspaper,
  promotion: TrendingUp,
  profile: User,
};
