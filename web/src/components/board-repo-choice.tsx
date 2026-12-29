import { useEffect, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { useT, type MessageKey } from "@/i18n";
import { ApiError } from "@/lib/api";
import { boardErrorMessage, connectBoardRepo, createBoardRepo, fetchBoardRepo, type BoardRepoProposal } from "@/lib/board";

// Where a board goes when its code is public, or may be (ADR 0096): a private repository of its own first,
// one that exists, or the code's. This only hands a remote back: sharing on it stays the caller's dialog.

/** The refusals worded here; any other shows the bridge's own sentence. */
const WHY: Record<string, MessageKey> = {
  "no-gh": "project.members.why.noGh",
  "signed-out": "project.members.why.signedOut",
  "rate-limit": "project.members.why.rateLimit",
  offline: "project.boardRepo.why.unsure",
  timeout: "project.boardRepo.why.unsure",
  "no-right": "project.boardRepo.why.noRight",
  refused: "project.boardRepo.why.refused",
  taken: "project.boardRepo.why.taken",
  "not-private": "project.boardRepo.why.notPrivate",
  unfinished: "project.boardRepo.why.unfinished",
  address: "project.boardRepo.why.address",
  unreadable: "project.boardRepo.why.unreadable",
  busy: "project.boardRepo.why.busy",
};

type Place = "own" | "existing" | "code";
const FIELD = "h-11 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50";

export function BoardRepoChoice({ repo, codeRemote, onRemote, onCode, onCancel }: { repo: string; codeRemote: string; onRemote: (remote: string) => Promise<void>; onCode: () => void; onCancel: () => void }) {
  const t = useT();
  const [place, setPlace] = useState<Place>("own");
  const [plan, setPlan] = useState<BoardRepoProposal | null>(null);
  const [owner, setOwner] = useState("");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const worded = (e: unknown) => {
    const key = e instanceof ApiError && e.kind ? WHY[e.kind] : undefined;
    return key ? t(key) : boardErrorMessage(e);
  };
  const show = (p: BoardRepoProposal) => {
    setPlan(p);
    setOwner(p.owner);
    setName(p.name);
  };

  useEffect(() => {
    const ac = new AbortController();
    fetchBoardRepo(repo, undefined, ac.signal)
      .then((p) => !ac.signal.aborted && show(p))
      .catch((e: unknown) => !ac.signal.aborted && setError(worded(e)));
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening
  }, [repo]);

  async function guard(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(worded(e));
      setConfirming(false);
      // What a failure left on GitHub is read back, so that the next try continues it.
      if (place === "own") await fetchBoardRepo(repo, owner && name ? { owner, name } : undefined).then(show, () => {});
    } finally {
      setBusy(false);
    }
  }
  const create = (o: string, n: string) => guard(async () => onRemote((await createBoardRepo(repo, o, n)).remote));

  const next = () => {
    if (place === "code") return onCode();
    if (place === "existing") return void guard(async () => onRemote((await connectBoardRepo(repo, address.trim())).remote));
    if (plan?.unfinished) {
      const [o, n] = plan.unfinished.split("/") as [string, string];
      return void create(o, n);
    }
    void guard(async () => {
      const p = await fetchBoardRepo(repo, { owner, name });
      show(p);
      // `null` (GitHub could not say) goes on: the bridge asks again before it creates.
      if (p.taken) setError(t("project.boardRepo.why.taken"));
      else if (!p.unfinished) setConfirming(true);
    });
  };

  const said = error && (
    <p role="alert" className="text-destructive">
      {error}
    </p>
  );

  if (confirming)
    return (
      <>
        <p className="font-medium">{t("project.boardRepo.confirm")}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt>{t("project.boardRepo.owner")}</dt>
          <dd className="break-all font-mono">{owner}</dd>
          <dt>{t("project.boardRepo.name")}</dt>
          <dd className="break-all font-mono">{name}</dd>
          <dt>{t("project.boardRepo.visibility")}</dt>
          <dd className="font-medium">{t("project.boardRepo.private")}</dd>
        </dl>
        <p>{t("project.boardRepo.then")}</p>
        {said}
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirming(false)}>
            {t("project.boardRepo.back")}
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void create(owner, name)}>
            {t(busy ? "project.boardRepo.creating" : "project.boardRepo.create")}
          </Button>
        </div>
      </>
    );

  const option = (value: Place, label: string, hint: string, body?: ReactNode) => (
    <div className="flex flex-col gap-2">
      <label className="flex items-start gap-2">
        <input type="radio" name="board-place" checked={place === value} onChange={() => (setPlace(value), setError(null))} />
        <span>
          <span className="font-medium">{label}</span>
          <br />
          {hint}
        </span>
      </label>
      {place === value && body && <div className="flex flex-col gap-2 pl-5">{body}</div>}
    </div>
  );
  const ready = place === "code" || (place === "existing" ? address.trim() !== "" : !!plan && (!!plan.unfinished || name.trim() !== ""));

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        next();
      }}
    >
      <fieldset disabled={busy} className="flex flex-col gap-3">
        <legend className="mb-2 font-medium">{t("project.boardRepo.ask")}</legend>
        {option(
          "own",
          t("project.boardRepo.own"),
          t("project.boardRepo.ownHint"),
          plan?.unfinished ? (
            <p>{t("project.boardRepo.resume", { name: plan.unfinished })}</p>
          ) : plan ? (
            <>
              <label className="flex flex-col gap-1">
                {t("project.boardRepo.owner")}
                <select value={owner} onChange={(e) => setOwner(e.target.value)} className={FIELD}>
                  {plan.owners.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                {t("project.boardRepo.name")}
                <input value={name} onChange={(e) => setName(e.target.value.trim())} autoCapitalize="none" autoCorrect="off" spellCheck={false} className={`${FIELD} font-mono`} />
              </label>
            </>
          ) : (
            !error && <p role="status">{t("project.boardRepo.loading")}</p>
          ),
        )}
        {option(
          "existing",
          t("project.boardRepo.existing"),
          t("project.boardRepo.existingHint"),
          <label className="flex flex-col gap-1">
            {t("project.boardRepo.address")}
            <input value={address} onChange={(e) => setAddress(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} className={`${FIELD} font-mono`} />
          </label>,
        )}
        {option("code", t("project.boardRepo.code", { remote: codeRemote }), t("project.boardRepo.codeHint"))}
      </fieldset>
      {said}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onCancel}>
          {t("project.share.cancel")}
        </Button>
        <Button type="submit" size="sm" disabled={busy || !ready}>
          {t("project.boardRepo.next")}
        </Button>
      </div>
    </form>
  );
}
