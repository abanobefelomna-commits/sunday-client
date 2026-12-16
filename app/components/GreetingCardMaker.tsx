"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Download,
  MessageCircle,
  Palette,
  Send,
  Share2,
  Sparkles,
  Users,
} from "lucide-react";
import { getChildren, getServants, getStoredUser, type AuthUser } from "../lib/api";
import {
  buildParentRecipients,
  buildManualRecipient,
  buildServantRecipients,
  buildWhatsAppUrl,
  canPickServantRecipients,
  canShareParentContacts,
  maskPhone,
  type Recipient,
} from "../lib/christmas-activities";
import { useGreetingCardFonts } from "../lib/christmas-fonts";
import {
  CARD_HEIGHT,
  CARD_TEXT_COLORS,
  CARD_TEMPLATES,
  CARD_WIDTH,
  buildCardShareText,
  clampMessageSize,
  defaultCardFontId,
  defaultCardMessage,
  fontsForLanguage,
  resolveCardFont,
  resolveTemplate,
  renderGreetingCard,
  type CardLanguage,
  type CardTemplateId,
} from "../lib/greeting-card";
import { useI18n, type AppMessageKey } from "../lib/app-i18n";

const FONT_LABEL_KEYS: Record<string, AppMessageKey> = {
  aref: "activities.fontAref",
  lateef: "activities.fontLateef",
  katibeh: "activities.fontKatibeh",
  lalezar: "activities.fontLalezar",
  cairo: "activities.fontCairo",
  greatvibes: "activities.fontGreatVibes",
  dancingscript: "activities.fontDancing",
  caveat: "activities.fontCaveat",
};

const TEMPLATE_LABEL_KEYS: Record<CardTemplateId, AppMessageKey> = {
  night: "activities.templateNight",
  royal: "activities.templateRoyal",
  evergreen: "activities.templateEvergreen",
};

const COLOR_LABEL_KEYS: Record<string, AppMessageKey> = {
  gold: "activities.colorGold",
  cream: "activities.colorCream",
  white: "activities.colorWhite",
  blush: "activities.colorBlush",
  mint: "activities.colorMint",
};

const CARD_FILE_NAME = "sunday-school-christmas-card.png";

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("empty canvas"));
    }, "image/png");
  });
}

function triggerDownload(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = CARD_FILE_NAME;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export default function GreetingCardMaker() {
  const { t, number, locale } = useI18n();
  const initialLanguage: CardLanguage = locale === "en" ? "en" : "ar";

  const [language, setLanguage] = useState<CardLanguage>(initialLanguage);
  const [template, setTemplate] = useState<CardTemplateId>("night");
  const [fontId, setFontId] = useState(() => defaultCardFontId(initialLanguage));
  const [color, setColor] = useState("#ffd23f");
  const [messageSize, setMessageSize] = useState(1);
  const [to, setTo] = useState("");
  const [message, setMessage] = useState(() => defaultCardMessage(initialLanguage));
  const [from, setFrom] = useState("");
  const [reveal, setReveal] = useState(1);
  const [fontVersion, setFontVersion] = useState(0);

  const [downloadBusy, setDownloadBusy] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const [shareNotice, setShareNotice] = useState<"unsupported" | "error" | null>(null);

  const [userReady, setUserReady] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [parentRecipients, setParentRecipients] = useState<Recipient[]>([]);
  const [servantRecipients, setServantRecipients] = useState<Recipient[]>([]);
  const [recipientsLoading, setRecipientsLoading] = useState(true);
  const [recipientsFailed, setRecipientsFailed] = useState(false);
  const [selectedRecipient, setSelectedRecipient] = useState<Recipient | null>(null);
  const [manualName, setManualName] = useState("");
  const [manualPhone, setManualPhone] = useState("");
  const [manualError, setManualError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useGreetingCardFonts(true);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      setUser(getStoredUser());
      setUserReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const canContactParents = useMemo(() => canShareParentContacts(user), [user]);
  const canPickServants = useMemo(() => canPickServantRecipients(user), [user]);

  useEffect(() => {
    if (!userReady) return;
    let active = true;
    const load = async () => {
      const current = getStoredUser();
      if (!current) {
        queueMicrotask(() => {
          if (active) setRecipientsLoading(false);
        });
        return;
      }
      const tasks: Array<Promise<void>> = [];
      if (canShareParentContacts(current)) {
        tasks.push(
          getChildren({ limit: 100 })
            .then((res) => {
              if (active) {
                setParentRecipients(buildParentRecipients(Array.isArray(res?.data) ? res.data : []));
              }
            })
            .catch(() => {
              if (active) setRecipientsFailed(true);
            }),
        );
      }
      if (canPickServantRecipients(current)) {
        tasks.push(
          getServants()
            .then((res) => {
              if (active) {
                setServantRecipients(
                  buildServantRecipients(Array.isArray(res?.data) ? res.data : [], current),
                );
              }
            })
            .catch(() => {
              if (active) setRecipientsFailed(true);
            }),
        );
      }
      await Promise.all(tasks);
      if (active) setRecipientsLoading(false);
    };
    void load();
    return () => {
      active = false;
    };
  }, [userReady]);

  // Progressive handwriting reveal, disabled when reduced motion is requested.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      queueMicrotask(() => setReveal(1));
      return;
    }
    let frame = 0;
    const start = performance.now();
    const duration = 900;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - progress) ** 3;
      setReveal(eased);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [message, language]);

  // Wait for the selected web font so canvas renders with the real calligraphy.
  useEffect(() => {
    if (typeof document === "undefined" || !("fonts" in document)) return;
    let active = true;
    const selected = resolveCardFont(fontId, language);
    const load = async () => {
      try {
        await document.fonts.load(`${selected.weight} 64px "${selected.family}"`);
        await document.fonts.ready;
        if (active) queueMicrotask(() => setFontVersion((value) => value + 1));
      } catch {
        // Fall back to Cairo/sans-serif silently.
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [fontId, language]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    renderGreetingCard(ctx, {
      template,
      language,
      fontId,
      textColor: color,
      messageSize: clampMessageSize(messageSize),
      to,
      message,
      from,
      reveal,
    });
  }, [template, language, fontId, color, messageSize, to, message, from, reveal, fontVersion]);

  const shareText = useMemo(
    () => buildCardShareText({ language, to, message, from }),
    [language, to, message, from],
  );
  const whatsappUrl = useMemo(
    () =>
      selectedRecipient
        ? buildWhatsAppUrl(selectedRecipient.phone, shareText)
        : null,
    [selectedRecipient, shareText],
  );

  const changeLanguage = (next: CardLanguage) => {
    if (next === language) return;
    const previousDefault = defaultCardMessage(language);
    setLanguage(next);
    setMessage((current) =>
      !current.trim() || current === previousDefault ? defaultCardMessage(next) : current,
    );
    setFontId((current) =>
      fontsForLanguage(next).some((font) => font.id === current)
        ? current
        : defaultCardFontId(next),
    );
  };

  const chooseRecipient = (recipient: Recipient) => {
    setSelectedRecipient(recipient);
    setTo((current) => (current.trim() ? current : recipient.name));
  };

  const submitManualRecipient = () => {
    const recipient = buildManualRecipient(manualName, manualPhone);
    if (!recipient) {
      setManualError(t("activities.manualInvalid"));
      return;
    }
    setManualError(null);
    chooseRecipient(recipient);
  };

  const handleDownload = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setDownloadBusy(true);
    setDownloadError(false);
    try {
      const blob = await canvasToBlob(canvas);
      triggerDownload(blob);
    } catch {
      setDownloadError(true);
    } finally {
      setDownloadBusy(false);
    }
  }, []);

  const handleShare = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setShareNotice(null);
    try {
      const blob = await canvasToBlob(canvas);
      const file = new File([blob], CARD_FILE_NAME, { type: "image/png" });
      if (
        typeof navigator !== "undefined" &&
        typeof navigator.share === "function" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [file] })
      ) {
        await navigator.share({
          files: [file],
          title: t("activities.shareTitle"),
          text: shareText,
        });
        return;
      }
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({ title: t("activities.shareTitle"), text: shareText });
        return;
      }
      triggerDownload(blob);
      setShareNotice("unsupported");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setShareNotice("error");
    }
  }, [shareText, t]);

  const activeTemplate = resolveTemplate(template);
  const activeFont = resolveCardFont(fontId, language);
  const previewMessage = message.trim() || defaultCardMessage(language);

  return (
    <section className="surface surface-pad activities-card-maker" aria-labelledby="card-maker-title">
      <div className="activities-section-head">
        <div>
          <h2 id="card-maker-title" className="activities-title">
            <Palette className="h-5 w-5" aria-hidden="true" /> {t("activities.cardTitle")}
          </h2>
          <p className="activities-subtitle">{t("activities.cardSubtitle")}</p>
        </div>
        <span className="activities-privacy-chip">
          <Sparkles className="h-4 w-4" aria-hidden="true" /> {t("activities.cardPrivacy")}
        </span>
      </div>

      <div className="activities-card-grid">
        <div className="activities-card-controls">
          <fieldset className="activities-fieldset">
            <legend>{t("activities.cardTemplate")}</legend>
            <div
              className="activities-template-grid"
              role="radiogroup"
              aria-label={t("activities.cardTemplatesAria")}
            >
              {CARD_TEMPLATES.map((item) => {
                const active = template === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`activities-template${active ? " is-active" : ""}`}
                    style={{
                      background: `linear-gradient(160deg, ${item.colors[0]}, ${item.colors[1]} 60%, ${item.colors[2]})`,
                    }}
                    onClick={() => setTemplate(item.id)}
                  >
                    <span className="activities-template-star" aria-hidden="true">
                      ★
                    </span>
                    <span>{t(TEMPLATE_LABEL_KEYS[item.id])}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="activities-row">
            <div className="activities-fieldset">
              <span className="activities-legend">{t("activities.cardLanguage")}</span>
              <div className="activities-segment" role="group" aria-label={t("activities.cardLanguage")}>
                <button
                  type="button"
                  aria-pressed={language === "ar"}
                  className={language === "ar" ? "is-active" : ""}
                  onClick={() => changeLanguage("ar")}
                >
                  {t("activities.langAr")}
                </button>
                <button
                  type="button"
                  aria-pressed={language === "en"}
                  className={language === "en" ? "is-active" : ""}
                  onClick={() => changeLanguage("en")}
                >
                  {t("activities.langEn")}
                </button>
              </div>
            </div>

            <label className="fld activities-font-field">
              <span>{t("activities.cardFont")}</span>
              <select
                value={activeFont.id}
                onChange={(event) => setFontId(event.target.value)}
                aria-label={t("activities.cardFont")}
              >
                {fontsForLanguage(language).map((font) => (
                  <option key={font.id} value={font.id}>
                    {t(FONT_LABEL_KEYS[font.id] ?? "activities.cardFont")}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="activities-fieldset">
            <span className="activities-legend">{t("activities.cardColor")}</span>
            <div
              className="activities-color-row"
              role="radiogroup"
              aria-label={t("activities.cardColorsAria")}
            >
              {CARD_TEXT_COLORS.map((item) => {
                const active = color === item.hex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={t(COLOR_LABEL_KEYS[item.id] ?? "activities.cardColor")}
                    title={t(COLOR_LABEL_KEYS[item.id] ?? "activities.cardColor")}
                    className={`activities-color-swatch${active ? " is-active" : ""}`}
                    style={{ background: item.hex }}
                    onClick={() => setColor(item.hex)}
                  >
                    {active ? <Check className="h-4 w-4" aria-hidden="true" /> : null}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="fld activities-size-field">
            <span>
              {t("activities.cardSize")} — {number(Math.round(messageSize * 100))}%
            </span>
            <input
              type="range"
              min={0.8}
              max={1.35}
              step={0.05}
              value={messageSize}
              onChange={(event) => setMessageSize(Number(event.target.value))}
              aria-label={t("activities.cardSize")}
            />
          </label>

          <div className="form-grid">
            <label className="fld full">
              <span>{t("activities.cardTo")}</span>
              <input
                value={to}
                onChange={(event) => setTo(event.target.value)}
                placeholder={t("activities.cardToPlaceholder")}
                maxLength={60}
              />
            </label>
            <label className="fld full">
              <span>{t("activities.cardMessage")}</span>
              <textarea
                rows={3}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                placeholder={t("activities.cardMessagePlaceholder")}
                maxLength={260}
              />
              <small className="activities-char-count">
                {t("activities.charCount", { count: number(message.length) })}
              </small>
            </label>
            <label className="fld full">
              <span>{t("activities.cardFrom")}</span>
              <input
                value={from}
                onChange={(event) => setFrom(event.target.value)}
                placeholder={t("activities.cardFromPlaceholder")}
                maxLength={60}
              />
            </label>
          </div>

          <div className="activities-card-actions">
            <button
              type="button"
              className="btn activities-download-btn"
              onClick={() => void handleDownload()}
              disabled={downloadBusy}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              {downloadBusy ? t("activities.downloading") : t("activities.downloadPng")}
            </button>
            <button
              type="button"
              className="btn ghost activities-share-btn"
              onClick={() => void handleShare()}
            >
              <Share2 className="h-4 w-4" aria-hidden="true" /> {t("activities.shareCard")}
            </button>
          </div>
          {downloadError ? (
            <p className="msg err" role="alert">
              {t("activities.downloadError")}
            </p>
          ) : null}
          {shareNotice ? (
            <p
              className={shareNotice === "error" ? "msg err" : "activities-muted"}
              role={shareNotice === "error" ? "alert" : "status"}
            >
              {shareNotice === "unsupported"
                ? t("activities.shareUnsupported")
                : t("activities.shareError")}
            </p>
          ) : null}
        </div>

        <div className="activities-card-preview">
          <div className="activities-canvas-frame">
            <canvas
              ref={canvasRef}
              width={CARD_WIDTH}
              height={CARD_HEIGHT}
              className="activities-card-canvas"
              role="img"
              aria-label={`${t("activities.cardPreviewAria")}: ${previewMessage}`}
              data-template={template}
              data-language={language}
            >
              {previewMessage}
            </canvas>
          </div>
          <p className="activities-preview-caption">
            {t("activities.cardTemplate")}: {t(TEMPLATE_LABEL_KEYS[activeTemplate.id])} ·{" "}
            {t("activities.cardFont")}: {t(FONT_LABEL_KEYS[activeFont.id] ?? "activities.cardFont")}
          </p>
        </div>
      </div>

      <div className="activities-recipients">
        <div className="activities-section-head">
          <div>
            <h3 className="activities-title activities-title--sm">
              <MessageCircle className="h-5 w-5" aria-hidden="true" /> {t("activities.recipientsTitle")}
            </h3>
            <p className="activities-subtitle">{t("activities.recipientsHint")}</p>
          </div>
          <span className="activities-privacy-chip">
            <Users className="h-4 w-4" aria-hidden="true" /> {t("activities.phoneMaskedNote")}
          </span>
        </div>

        {recipientsFailed ? (
          <p className="msg err" role="status">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" /> {t("activities.loadFailed")}
          </p>
        ) : null}

        {recipientsLoading ? (
          <p className="activities-muted">{t("activities.loadingRecipients")}</p>
        ) : (
          <div className="activities-recipient-groups" role="group" aria-label={t("activities.recipientAria")}>
            {canContactParents ? (
              <div className="activities-recipient-group">
                <h4>{t("activities.parentsGroup")}</h4>
                {parentRecipients.length === 0 ? (
                  <p className="activities-muted">{t("activities.noParents")}</p>
                ) : (
                  <div className="activities-recipient-list">
                    {parentRecipients.map((recipient) => {
                      const active = selectedRecipient?.id === recipient.id;
                      return (
                        <button
                          key={recipient.id}
                          type="button"
                          className={`activities-recipient${active ? " is-selected" : ""}`}
                          aria-pressed={active}
                          onClick={() => chooseRecipient(recipient)}
                        >
                          <span className="activities-recipient-name">{recipient.name}</span>
                          {recipient.subtitle ? (
                            <span className="activities-recipient-sub">{recipient.subtitle}</span>
                          ) : null}
                          <span className="activities-recipient-phone" dir="ltr">
                            {maskPhone(recipient.phone)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : null}

            {canPickServants ? (
              <div className="activities-recipient-group">
                <h4>{t("activities.servantsGroup")}</h4>
                {servantRecipients.length === 0 ? (
                  <p className="activities-muted">{t("activities.noRecipients")}</p>
                ) : (
                  <div className="activities-recipient-list">
                    {servantRecipients.map((recipient) => {
                      const active = selectedRecipient?.id === recipient.id;
                      return (
                        <button
                          key={recipient.id}
                          type="button"
                          className={`activities-recipient${active ? " is-selected" : ""}`}
                          aria-pressed={active}
                          onClick={() => chooseRecipient(recipient)}
                        >
                          <span className="activities-recipient-name">{recipient.name}</span>
                          {recipient.subtitle ? (
                            <span className="activities-recipient-sub">{recipient.subtitle}</span>
                          ) : null}
                          <span className="activities-recipient-phone" dir="ltr">
                            {maskPhone(recipient.phone)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : null}

            <div className="activities-recipient-group activities-manual-group">
              <h4>{t("activities.manualGroup")}</h4>
              <form
                className="activities-manual-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  submitManualRecipient();
                }}
              >
                <label className="fld">
                  <span>{t("activities.manualName")}</span>
                  <input
                    value={manualName}
                    onChange={(event) => setManualName(event.target.value)}
                    maxLength={60}
                    autoComplete="off"
                  />
                </label>
                <label className="fld">
                  <span>{t("activities.manualPhone")}</span>
                  <input
                    value={manualPhone}
                    onChange={(event) => {
                      setManualPhone(event.target.value);
                      if (manualError) setManualError(null);
                    }}
                    placeholder={t("activities.manualPhonePlaceholder")}
                    inputMode="tel"
                    dir="ltr"
                    autoComplete="off"
                  />
                </label>
                <button type="submit" className="btn ghost sm activities-manual-submit">
                  {t("activities.manualUse")}
                </button>
              </form>
              {manualError ? (
                <p className="msg err" role="alert">
                  {manualError}
                </p>
              ) : null}
              {userReady && !canContactParents && !canPickServants && parentRecipients.length === 0 ? (
                <p className="activities-muted">{t("activities.noRecipients")}</p>
              ) : null}
            </div>
          </div>
        )}

        <div className="activities-send-panel">
          {selectedRecipient ? (
            <div className="activities-selected">
              <span className="activities-legend">{t("activities.selectedRecipient")}</span>
              <div className="activities-selected-row">
                <span className="activities-recipient-name">{selectedRecipient.name}</span>
                <span className="activities-recipient-phone" dir="ltr">
                  {maskPhone(selectedRecipient.phone)}
                </span>
                <button
                  type="button"
                  className="chip"
                  onClick={() => setSelectedRecipient(null)}
                >
                  {t("activities.clearRecipient")}
                </button>
              </div>
            </div>
          ) : (
            <p className="activities-muted">{t("activities.noRecipientSelected")}</p>
          )}

          {whatsappUrl && selectedRecipient ? (
            <a
              className="btn activities-wa-btn"
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-whatsapp-recipient={selectedRecipient.id}
            >
              <Send className="h-4 w-4" aria-hidden="true" /> {t("activities.sendWhatsApp")}
            </a>
          ) : (
            <button type="button" className="btn activities-wa-btn" disabled>
              <Send className="h-4 w-4" aria-hidden="true" /> {t("activities.sendWhatsApp")}
            </button>
          )}
          <p className="activities-muted activities-send-hint">{t("activities.sendWhatsAppHint")}</p>
        </div>
      </div>
    </section>
  );
}
