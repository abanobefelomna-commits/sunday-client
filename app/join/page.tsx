import type { Metadata } from "next";
import JoinChurchFlow from "./join-church-flow";

export const metadata: Metadata = {
  title: "Join a Church | Sunday for Coptic Orthodox Churches",
  description: "Choose your church and role to create a Sunday School account.",
};

export default function JoinPage() {
  return <JoinChurchFlow />;
}
