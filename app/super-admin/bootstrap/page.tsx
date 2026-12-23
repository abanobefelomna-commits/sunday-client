import type { Metadata } from "next";
import SuperAdminBootstrapForm from "./bootstrap-form";

export const metadata: Metadata = {
  title: "الإعداد الأولي للمدير العام",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function SuperAdminBootstrapPage() {
  return <SuperAdminBootstrapForm />;
}
