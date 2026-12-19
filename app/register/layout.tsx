import type { ReactNode } from "react";
import { winterAuthFontVariables } from "../components/auth/winter-auth-fonts";
import "../styles/winter-church-auth.css";

export default function RegisterLayout({ children }: { children: ReactNode }) {
  return <div className={`wca-root ${winterAuthFontVariables}`}>{children}</div>;
}
