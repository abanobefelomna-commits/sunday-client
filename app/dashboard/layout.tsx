import type { ReactNode } from "react";
import { winterAuthFontVariables } from "../components/auth/winter-auth-fonts";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <div className={winterAuthFontVariables}>{children}</div>;
}
