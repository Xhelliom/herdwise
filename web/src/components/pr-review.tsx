import { useState } from "react";
import { useRevalidator } from "react-router";
import { Check, MessageSquareWarning } from "lucide-react";

import { Panel } from "@/components/card-panel";
import { buttonVariants } from "@/components/ui/button";
import { useT } from "@/i18n";
import { boardErrorMessage, reviewPr } from "@/lib/board";
import { setStatus } from "@/lib/status";
import { cn } from "@/lib/utils";

/** « Approve » and « Request changes » on an open PR; on the operator's own, why there is neither. */
export function PrReview({ repo, number, own }: { repo: string; number: number; own?: boolean }) {
  const t = useT();
  const revalidator = useRevalidator();
  const [asking, setAsking] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const send = async (action: "approve" | "request_changes") => {
    setBusy(true);
    try {
      const { delivery } = await reviewPr(repo, number, action, action === "approve" ? undefined : text);
      const said = action === "approve" ? "approved" : delivery === "sent" ? "sent" : delivery === "no-agent" ? "noAgent" : "posted";
      setStatus(t(`pr.review.${said}`), "success");
      setAsking(false);
      setText("");
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    } finally {
      setBusy(false);
      revalidator.revalidate();
    }
  };

  return (
    <Panel title={t("pr.review.title")}>
      {own ? (
        <p className="text-sm text-muted-foreground">{t("pr.review.own")}</p>
      ) : (
        <div className="flex flex-col gap-2">
          <button type="button" disabled={busy} onClick={() => void send("approve")} className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 w-full text-sm")}>
            <Check className="size-4" />
            {t("pr.review.approve")}
          </button>
          <button type="button" aria-expanded={asking} disabled={busy} onClick={() => setAsking((v) => !v)} className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 w-full text-sm")}>
            <MessageSquareWarning className="size-4" />
            {t("pr.review.request")}
          </button>
          {asking && (
            <>
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                aria-label={t("pr.review.text")}
                placeholder={t("pr.review.text")}
                rows={4}
                className="w-full rounded-lg border bg-background p-2 text-base"
              />
              <button type="button" disabled={busy || !text.trim()} onClick={() => void send("request_changes")} className={cn(buttonVariants({ variant: "success", size: "sm" }), "h-11 w-full text-sm")}>
                {t("pr.review.send")}
              </button>
            </>
          )}
        </div>
      )}
    </Panel>
  );
}
