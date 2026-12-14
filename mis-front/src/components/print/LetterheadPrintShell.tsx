"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useLanguage } from "../../../app/context/LanguageContext";

const LETTERHEAD_SRC = "/Letterhead01.jpg";

type Props = {
  title: string;
  subtitle?: string;
  children: ReactNode;
  paperClassName?: string;
  contentClassName?: string;
  pinFooterToPage?: boolean;
};

function joinClasses(...parts: Array<string | undefined | null | false>): string {
  return parts.filter(Boolean).join(" ");
}

export default function LetterheadPrintShell({
  title,
  subtitle,
  children,
  paperClassName,
  contentClassName,
  pinFooterToPage = false,
}: Props) {
  const { isDari, t } = useLanguage();
  const paperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pinFooterToPage) return;
    const paper = paperRef.current;
    const footer = paper?.querySelector<HTMLElement>(".letterhead-footer");
    if (!paper || !footer) return;

    const updateFooterPosition = () => {
      if (!paper.isConnected) return;
      const measuredPaper = paper.cloneNode(true) as HTMLElement;
      measuredPaper.style.cssText = "position:absolute;left:-100000px;top:0;width:210mm;max-width:none;min-height:0;margin:0;padding:0;display:block;visibility:hidden;";
      const header = measuredPaper.querySelector<HTMLElement>(".letterhead-header");
      const content = measuredPaper.querySelector<HTMLElement>(".letterhead-content");
      const measuredFooter = measuredPaper.querySelector<HTMLElement>(".letterhead-footer");
      if (!header || !content || !measuredFooter) return;

      content.style.cssText = "display:block;flex:none;box-sizing:border-box;min-height:0;";
      content.style.setProperty("padding", "10mm 14mm 8mm", "important");
      measuredFooter.style.cssText = "position:static;height:20mm;margin:0;";
      document.body.appendChild(measuredPaper);

      const paperWidth = measuredPaper.getBoundingClientRect().width;
      const pageHeight = paperWidth * (285 / 210);
      const totalHeight = header.getBoundingClientRect().height
        + content.getBoundingClientRect().height
        + measuredFooter.getBoundingClientRect().height;
      const spaceLeft = pageHeight - totalHeight;
      const gap = spaceLeft > paperWidth * (30 / 210) ? spaceLeft : 0;

      measuredPaper.remove();
      footer.style.setProperty("--report-footer-gap", `${Math.max(0, gap - 1)}px`);
    };

    updateFooterPosition();
    window.addEventListener("resize", updateFooterPosition);
    window.addEventListener("beforeprint", updateFooterPosition);
    void document.fonts?.ready.then(updateFooterPosition);

    return () => {
      window.removeEventListener("resize", updateFooterPosition);
      window.removeEventListener("beforeprint", updateFooterPosition);
    };
  }, [pinFooterToPage, children]);

  return (
    <>
      <style jsx global>{`
        html,
        body {
          margin: 0;
          padding: 0;
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
          font-family: "Times New Roman", Calibri, serif;
        }

        .letterhead-paper {
          display: flex;
          flex-direction: column;
          min-height: 297mm;
          overflow-wrap: anywhere;
        }

        .letterhead-header,
        .letterhead-footer {
          flex: none;
          width: 100%;
          background-repeat: no-repeat;
          background-size: 100% auto;
        }

        .letterhead-header {
          aspect-ratio: 210 / 45;
          background-position: center top;
        }

        .letterhead-footer {
          aspect-ratio: 210 / 20;
          background-position: center bottom;
        }

        .letterhead-content {
          flex: 1;
          min-width: 0;
          min-height: 0 !important;
          padding: 6mm 14mm 8mm !important;
        }

        .letterhead-content table {
          max-width: 100%;
        }

        .letterhead-content th,
        .letterhead-content td {
          overflow-wrap: anywhere;
        }

        @media screen and (max-width: 640px) {
          .letterhead-content {
            padding: 5mm 5mm 8mm !important;
          }

          .letterhead-content div[class*="min-w-"] {
            min-width: 0 !important;
          }
        }

        @media print {
          @page {
            size: A4 portrait;
            margin: 10mm 12mm;
          }

          html,
          body {
            height: auto !important;
            min-height: 0 !important;
            overflow: visible !important;
            background: #fff !important;
          }

          .letterhead-screen,
          .letterhead-paper {
            display: block !important;
            width: auto !important;
            max-width: none !important;
            height: auto !important;
            min-height: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
            overflow: visible !important;
            background: #fff !important;
            box-shadow: none !important;
          }

          .letterhead-header,
          .letterhead-footer {
            width: 100%;
            break-inside: avoid;
          }

          .letterhead-footer {
            margin-top: 6mm;
          }

          .letterhead-content {
            display: block;
            min-height: 0 !important;
            padding: 0 !important;
          }

          .letterhead-content thead { display: table-header-group; }
          .letterhead-content tr { break-inside: avoid; }
        }

        ${pinFooterToPage ? `
          @media print {
            @page {
              size: A4 portrait;
              margin: 6mm 0;
            }

            html,
            body {
              box-sizing: border-box !important;
              width: 100% !important;
              min-height: 0 !important;
              margin: 0 !important;
              padding: 0 !important;
              background: #fff !important;
            }

            .letterhead-screen {
              width: 100% !important;
              min-height: 0 !important;
              margin: 0 !important;
              padding: 0 !important;
              background: #fff !important;
            }

            .letterhead-paper {
              position: static !important;
              display: block !important;
              width: 210mm !important;
              max-width: none !important;
              min-height: 0 !important;
              margin: 0 !important;
              padding: 0 !important;
              background: #fff !important;
            }

            .letterhead-header,
            .letterhead-footer {
              width: 210mm !important;
              break-inside: avoid;
            }

            .letterhead-content {
              box-sizing: border-box !important;
              padding: 10mm 14mm 8mm !important;
            }

            .letterhead-footer {
              position: static !important;
              height: 20mm !important;
              margin: var(--report-footer-gap, 0) 0 0 !important;
              background-color: #fff !important;
            }
          }
        ` : ""}
      `}</style>

      <div className="letterhead-screen min-h-screen bg-[#ece7df] p-3 sm:p-6 print:bg-white print:p-0" dir={isDari ? "rtl" : "ltr"}>
        <div className="mx-auto mb-4 flex max-w-[900px] flex-wrap items-center justify-between gap-3 print:hidden">
          <div>
            <div className="text-lg font-bold text-slate-900">{title}</div>
            {subtitle ? <div className="text-sm text-slate-500">{subtitle}</div> : null}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              {t("print", "Print")}
            </button>
            <button
              type="button"
              onClick={() => window.close()}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              {t("close", "Close")}
            </button>
          </div>
        </div>

        <div
          ref={paperRef}
          className={joinClasses(
            "letterhead-paper mx-auto w-full max-w-[210mm] bg-white text-black shadow-[0_15px_60px_rgba(15,23,42,0.16)]",
            paperClassName
          )}
        >
          <div className="letterhead-header" aria-hidden="true" style={{ backgroundImage: `url('${LETTERHEAD_SRC}')` }} />
          <div className={joinClasses("letterhead-content", contentClassName)}>{children}</div>
          <div className="letterhead-footer" aria-hidden="true" style={{ backgroundImage: `url('${LETTERHEAD_SRC}')` }} />
        </div>
      </div>
    </>
  );
}
