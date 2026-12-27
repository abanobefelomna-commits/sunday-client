import type { PolicyDoc } from "./policies";

/**
 * The public "how this site works" page. Every statement about security and
 * data here describes what the code does today; change it when the code does.
 */
export function documentationLabel(locale: string): string {
  return locale === "ar" ? "دليل الموقع والأمان" : "How it works & security";
}

export const documentation: Record<"ar" | "en", PolicyDoc> = {
  ar: {
    title: "دليل الموقع والأمان",
    updated: "آخر تحديث: 26 ديسمبر 2026",
    intro:
      "هذه الصفحة تشرح بوضوح ما هو الموقع، وكيف تسجّل فيه، وأين تُحفظ البيانات، ومن يراها، ومن المسؤول عنه، حتى تستخدمه وأنت مطمئن وعلى علم.",
    sections: [
      {
        heading: "ما هو الموقع",
        paragraphs: [
          "مدارس الأحد مساحة رقمية لخدمة مدارس الأحد في الكنائس القبطية الأرثوذكسية: الفصول والخدام والأطفال، والحضور، والافتقاد والمتابعة، والأنشطة وأخبار الكنيسة.",
        ],
      },
      {
        heading: "كيف تسجّل",
        paragraphs: [
          "الكنيسة تُسجَّل مرة واحدة من صفحة تسجيل الكنيسة برمز إنشاء يعطيه مشرف المنصة، ثم تأكيد البريد الإلكتروني، وبعدها تُجهَّز قاعدة بيانات خاصة بالكنيسة.",
          "الخادم يسجّل من صفحة «إنشاء حساب» داخل كنيسته بالاسم والبريد الإلكتروني ورقم الهاتف بكود دولته وكلمة مرور من 10 أحرف على الأقل فيها حرف ورقم.",
          "اختيار دور «مسؤول» أو «أب كاهن» طلب فقط: الحساب يبدأ كخادم، ويوافق أب كاهن الكنيسة على الطلب. وإذا لم يكن للكنيسة كاهن مسجّل بعد، يراجعه مشرف المنصة.",
        ],
      },
      {
        heading: "ما البيانات المحفوظة",
        paragraphs: [
          "بيانات الحساب: الاسم والبريد ورقم الهاتف وكلمة المرور في صورة لا يمكن قراءتها.",
          "بيانات الخدمة التي تُدخلها الكنيسة: الفصول، وبيانات الأطفال، والحضور، وملاحظات المتابعة، والصور المرفوعة.",
        ],
      },
      {
        heading: "من يرى البيانات",
        paragraphs: [
          "الوصول حسب الدور: الخادم يرى فصوله، وقائد الفصل يرى فصله، والمسؤول يرى الخدمة المسؤول عنها، والأب الكاهن يرى خدمات كنيسته.",
          "لكل كنيسة قاعدة بيانات مستقلة، ولا يرى حساب في كنيسة بيانات كنيسة أخرى. وتوجد قاعدة مركزية لإدارة المنصة تحفظ سجل الكنائس وبيانات توجيه الدخول وطلبات الأدوار.",
        ],
      },
      {
        heading: "كيف نحمي البيانات",
        paragraphs: [
          "كلمات المرور تُحفظ بخوارزمية Argon2id، فلا يستطيع أحد قراءتها، ولا حتى المطوّر.",
          "الاتصال بالموقع مشفّر (HTTPS)، وجلسة الدخول في كوكيز لا تقرؤها سكربتات الصفحة (HttpOnly) ولا تُرسل من مواقع أخرى (SameSite Strict).",
          "محاولات الدخول المتكررة يتم تحديدها وإبطاؤها، والصلاحيات يتحقق منها الخادم مع كل طلب.",
          "لا يوجد نظام آمن بنسبة مئة في المئة. احفظ كلمة مرورك، واخرج من حسابك على الأجهزة المشتركة، وأبلغنا فورًا بأي شيء مريب.",
        ],
      },
      {
        heading: "ما يُحفظ على جهازك",
        paragraphs: [
          "كوكيز لجلسة الدخول ولغة العرض، وعلامة أنك شاهدت شاشة المقدمة.",
          "نسخة مشفّرة من البيانات المسموح لك برؤيتها حتى تسجّل الحضور بدون إنترنت، وتُمسح عند تسجيل الخروج أو تبديل الحساب أو بعد 30 يومًا من عدم الاستخدام.",
        ],
      },
      {
        heading: "الخدمات والمصادر الخارجية",
        paragraphs: [
          "الاستضافة وإحصاءات الزيارات: Vercel (تُحذف معرّفات السجلات وما بعد علامة الاستفهام من الروابط قبل إرسال الإحصاءات). قواعد البيانات: PostgreSQL لدى Neon.",
          "رسائل البريد: Resend. الإشعارات: Firebase من Google. التحقق من أنك لست برنامجًا آليًا عند تسجيل كنيسة: Cloudflare Turnstile.",
          "المساعد الذكي يرسل ما تكتبه فيه إلى مزوّدي نماذج خارجيين. فيديوهات الأخبار قد تُعرض من YouTube أو Vimeo.",
          "الكتاب المقدس عبر رابط لموقع agiosbible.com، ونصوص السنكسار تُدخل وتُراجع قبل نشرها مع ذكر المصدر عند توفره.",
          "بُني الموقع بتقنيات Next.js وReact وPostgreSQL.",
        ],
      },
      {
        heading: "المسؤول عن الموقع والمطوّر",
        paragraphs: [
          "المسؤول عن الموقع: كنيسة السيدة العذراء مريم والأنبا كاراس بنزلة فرج الله.",
          "تم تطوير هذا الموقع بفضل الله. المطوّر: فيلوباتير مينا فهمي.",
          "للتواصل: واتساب أو اتصال على 012 7498 9983.",
        ],
      },
    ],
  },
  en: {
    title: "How it works & security",
    updated: "Last updated: 26 December 2026",
    intro:
      "This page explains what the site is, how to register, where data is kept, who can see it and who is responsible, so you can use it knowing what happens to your information.",
    sections: [
      {
        heading: "What this is",
        paragraphs: [
          "Sunday School is a digital workspace for Coptic Orthodox Sunday School ministry: classes, servants and children, attendance, visitation and follow-up, activities and church news.",
        ],
      },
      {
        heading: "Registering",
        paragraphs: [
          "A church registers once with a creation code from the platform supervisor, confirms its email address, and then gets its own database.",
          "A servant creates an account inside their church with name, email, phone number with country code, and a password of at least 10 characters with a letter and a number.",
          "Choosing administrator or priest is only a request: the account starts as a servant and a priest of the church approves it. A church with no registered priest yet is reviewed by the platform supervisor.",
        ],
      },
      {
        heading: "What is stored",
        paragraphs: [
          "Account data: name, email, phone number and a password that cannot be read back.",
          "Ministry data entered by the church: classes, children, attendance, follow-up notes and uploaded photos.",
        ],
      },
      {
        heading: "Who can see it",
        paragraphs: [
          "Access follows your role: servants see their classes, class leaders their class, administrators the service they manage, and priests their church's services.",
          "Every church has its own database and one church cannot see another's data. A central platform database holds the church list, sign-in routing and role requests.",
        ],
      },
      {
        heading: "How it is protected",
        paragraphs: [
          "Passwords are hashed with Argon2id, so nobody can read them, including the developer.",
          "Connections are encrypted (HTTPS), and the session lives in cookies that page scripts cannot read (HttpOnly) and other sites cannot send (SameSite Strict).",
          "Repeated sign-in attempts are limited and slowed, and the server checks permissions on every request.",
          "No system is completely secure. Protect your password, sign out on shared devices and report anything suspicious.",
        ],
      },
      {
        heading: "What stays on your device",
        paragraphs: [
          "Cookies for your session and language, and a note that you have seen the intro screen.",
          "An encrypted copy of the data you may see, so attendance works without internet. It is cleared on sign-out, account switch or after 30 days without use.",
        ],
      },
      {
        heading: "External services and sources",
        paragraphs: [
          "Hosting and visit statistics: Vercel (record identifiers and query strings are removed from addresses before they are sent). Databases: PostgreSQL at Neon.",
          "Email: Resend. Notifications: Google Firebase. Bot check during church registration: Cloudflare Turnstile.",
          "The AI assistant sends what you type to external model providers. News videos may play from YouTube or Vimeo.",
          "The Bible is a link to agiosbible.com; Synaxarium texts are entered and approved before publication, with the source where available.",
          "Built with Next.js, React and PostgreSQL.",
        ],
      },
      {
        heading: "Responsibility and development",
        paragraphs: [
          "Responsible for the site: The Church of the Virgin Mary and Anba Karas in Nazlet Faragallah.",
          "Developed by the grace of God. Developer: Philopateer Mina Fahmy.",
          "Contact: WhatsApp or phone 012 7498 9983.",
        ],
      },
    ],
  },
};
