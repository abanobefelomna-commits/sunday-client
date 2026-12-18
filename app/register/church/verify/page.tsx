import type { Metadata } from "next";
import ChurchVerifyFlow from "./verify-flow";

export const metadata: Metadata = {
  title: "Verify Church Registration | Sunday for Coptic Orthodox Churches",
  description: "Confirm your email to finish registering a church workspace.",
  robots: { index: false, follow: false },
};

export default function ChurchVerifyPage() {
  return <ChurchVerifyFlow />;
}
