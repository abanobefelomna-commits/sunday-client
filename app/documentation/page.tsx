import type { Metadata } from "next";
import DocumentationNotice from "../components/public-site/DocumentationNotice";

export const metadata: Metadata = {
  title: "دليل الموقع والأمان | مدارس الأحد",
  description: "كيف تعمل منصة مدارس الأحد: التسجيل، البيانات، من يراها، الأمان، الخدمات الخارجية، والمسؤول عن الموقع.",
};

export default function DocumentationPage() {
  return <DocumentationNotice />;
}
