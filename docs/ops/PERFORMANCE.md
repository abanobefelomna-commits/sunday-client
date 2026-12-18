# دليل تشغيل الأداء (Performance Operations Guide)

## 1) مطابقة منطقة Vercel Functions مع منطقة Neon

كل طلب API يمر بالتسلسل التالي:
`resolveTenantRequest` (Platform DB) ← `getAuthUser` (cache 15ث أو Tenant DB) ← `getAccessContext` (cache 15ث أو Tenant DB) ← استعلام بيانات الصفحة.

إذا كانت Vercel Functions تعمل في `iad1` (شرق أمريكا) بينما مشاريع Neon في `eu-central-1` (فرانكفورت) أو `me-central-1`، كل استعلام يضيف 60–150ms إضافية.

**إجراء مطلوب من المالك:**
1. راجع منطقة مشروع Platform DB وقواعد الكنائس في Neon Console.
2. أضف الحقل التالي إلى `vercel.json` مطابقًا لأقرب منطقة Vercel لقاعدة Neon:
   - Neon `eu-central-1` (فرانكفورت) ← `"regions": ["fra1"]`
   - Neon `eu-west-1` (أيرلندا) ← `"regions": ["dub1"]`
   - Neon `us-east-1` (فرجينيا) ← `"regions": ["iad1"]`
   - Neon `us-east-2` (أوهايو) ← `"regions": ["cle1"]`

```json
{
  "regions": ["fra1"],
  "crons": [...]
}
```

## 2) Neon Autosuspend و Keep-Warm

على الخطط المجانية/الاقتصادية في Neon، تتوقف الـ compute بعد فترة خمول مما يسبب cold start من 0.5 إلى 2 ثانية.

- **الخيار الأفضل للإنتاج:** تعطيل `autosuspend` (أو رفعه إلى 15+ دقيقة) لقاعدة المنصة والقواعد النشطة.
- **خيار keep-warm بدون تكلفة عالية:** يوجد endpoint خفيف `GET /api/health` ينفّذ `SELECT 1` فقط على Platform DB بدون أي بيانات حساسة. يمكن إضافة cron كل 4 دقائق (على Pro أو خدمة خارجية مثل UptimeRobot / BetterStack):
  ```
  */4 * * * *  ->  GET https://<domain>/api/health
  ```

## 3) قياس الاختناق عبر `Server-Timing`

يتم إرسال ترويسة `Server-Timing` تلقائيًا في:
- بيئة التطوير (`NODE_ENV !== 'production'`)
- بيئات Preview على Vercel (`VERCEL_ENV === 'preview'`)
- الإنتاج عند تفعيل المتغير `ENABLE_SERVER_TIMING=true` مؤقتًا فقط.

تُظهر الترويسة:
`tenant;dur=X, auth;dur=Y, access;dur=Z, data;dur=W, total;dur=T`

## 4) ضغط الصور الموجودة وMigration 025

1. خذ نسخة احتياطية / branch على Neon قبل أي تعديل.
2. شغّل `db/tenant/025_media_metadata.sql` يدويًا على قاعدة الاختبار ثم الإنتاج.
3. شغّل سكربت ضغط الصور في وضع المعاينة أولًا (الافتراضي `--dry-run`):
   ```bash
   DATABASE_URL="postgres://..." node scripts/recompress-images.mjs
   ```
4. بعد مراجعة التوفير المتوقع ونجاح التحقق على نسخة Neon، طبّق الضغط:
   ```bash
   DATABASE_URL="postgres://..." node scripts/recompress-images.mjs --apply
   ```
   (يمكن تحديد جدول واحد عبر `--table=servants`).
