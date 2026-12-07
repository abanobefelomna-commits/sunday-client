import type { Metadata } from "next";
import ChurchProvisioningFlow from "./provisioning-flow";

export const metadata: Metadata = {
  title: "Preparing your Church | Sunday for Coptic Orthodox Churches",
  robots: { index: false, follow: false },
};

export default function ChurchProvisioningPage() {
  return <ChurchProvisioningFlow />;
}
