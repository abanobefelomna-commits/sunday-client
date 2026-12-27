"use client";

import Link from "next/link";
import { PublicFlowShell } from "./PublicFlowShell";
import { usePublicLocale } from "./use-public-locale";
import { documentation } from "./documentation";

export default function DocumentationNotice() {
  const { locale, messages } = usePublicLocale();
  const doc = documentation[locale === "ar" ? "ar" : "en"];
  return (
    <PublicFlowShell>
      <article className={"pf-policyBody"}>
        <span className={"pf-flowEyebrow"}>{messages.name}</span>
        <h1>{doc.title}</h1>
        <p className={"pf-policyUpdated"}>{doc.updated}</p>
        <p>{doc.intro}</p>
        {doc.sections.map((section) => (
          <section key={section.heading}>
            <h2>{section.heading}</h2>
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </section>
        ))}
        <p>
          <Link href="/privacy">{messages.privacy}</Link> · <Link href="/terms">{messages.terms}</Link>
        </p>
        <Link className={"pf-flowAction"} href="/">{messages.nav.home}</Link>
      </article>
    </PublicFlowShell>
  );
}
