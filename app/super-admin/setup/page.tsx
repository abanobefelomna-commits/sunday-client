import type { Metadata } from "next";
import SuperAdminSetupForm from "./setup-form";

export const metadata: Metadata = {
  title: "Set Your Super Admin Password",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function SuperAdminSetupPage() {
  return <SuperAdminSetupForm />;
}
