import type { ReactNode } from "react";
import { authScreensFontVariables } from "../components/auth/auth-screens-fonts";
import "../styles/auth-screens.css";

export default function ForgotPasswordLayout({ children }: { children: ReactNode }) {
  return <div className={authScreensFontVariables}>{children}</div>;
}
