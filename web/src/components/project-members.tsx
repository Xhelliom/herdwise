import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";

import { MAIN_BRANCH_CHANGED } from "@/components/main-branch-protection";
import { Button, buttonVariants } from "@/components/ui/button";
import { useCopy } from "@/hooks/use-copy";
import { usePendingConfirm } from "@/hooks/use-pending-confirm";
import { useLocale, useT, type MessageKey } from "@/i18n";
import { ApiError } from "@/lib/api";
import {
  boardErrorMessage,
  cancelInvitation,
  cardPath,
  checkRemoval,
  fetchInviteMessage,
  fetchMembers,
  inviteMember,
  removeMember,
  type Member,
  type MemberGesture,
  type MemberRemoval,
  type MemberRepo,
  type Members,
  type RepoRole,
} from "@/lib/board";

// « Membres » (ADR 0095): who is on the project on GitHub, invite, send the message, remove. Read when
// the screen is, never on a tick; nothing is written before the button that says what it does.

/** Every refusal the bridge names, worded here; any other shows its own sentence. */
const WHY: Record<string, MessageKey> = {
  "no-gh": "project.members.why.noGh",
  "signed-out": "project.members.why.signedOut",
  offline: "project.members.why.offline",
  timeout: "project.members.why.timeout",
  "rate-limit": "project.members.why.rateLimit",
  "no-right": "project.members.why.noRight",
  "not-found": "project.members.why.notFound",
  refused: "project.members.why.refused",
  "other-host": "project.members.why.otherHost",
  "no-remote": "project.members.why.noRemote",
  mixed: "project.members.why.mixed",
  organization: "project.members.why.organization",
  self: "project.members.why.self",
  owner: "project.members.why.owner",
  "read-only": "project.members.why.readOnly",
  "no-account": "project.members.why.noAccount",
  login: "project.members.why.login",
  absent: "project.members.why.absent",
  address: "project.members.why.address",
};
const RIGHT: Record<string, MessageKey> = { admin: "project.members.right.admin", maintain: "project.members.right.write", write: "project.members.right.write" };

function useWhy() {
  const t = useT();
  return (kind: string | undefined, fallback: string) => (kind && WHY[kind] ? t(WHY[kind]) : fallback);
}

type View =
  | { at: "list" }
  | { at: "invite" }
  | { at: "sent"; login: string; gesture: MemberGesture | null; message: string | null }
  | { at: "remove"; preview: MemberRemoval }
  | { at: "removed"; preview: MemberRemoval; gesture: MemberGesture };

/** Focus lands on each screen's heading, so a keyboard and a screen reader follow. */
function Heading({ children }: { children: ReactNode }) {
  const focus = useCallback((el: HTMLHeadingElement | null) => el?.focus(), []);
  return (
    <h3 ref={focus} tabIndex={-1} className="font-semibold outline-none">
      {children}
    </h3>
  );
}

const Box = ({ children }: { children: ReactNode }) => <div className="flex flex-col gap-2 rounded-xl border border-status-blocked/40 bg-status-blocked/10 p-3">{children}</div>;

const Away = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline", size: "sm" })}>
    {children}
  </a>
);

const Peers = () => {
  const t = useT();
  return (
    <Link to="/settings?tab=peers" className={buttonVariants({ variant: "outline", size: "sm" })}>
      {t("project.members.peers")}
    </Link>
  );
};

/** The repositories GitHub knows: read or not, a gesture goes to each, and says which failed. */
const onGithub = (repos: MemberRepo[]) => repos.filter((r) => r.name !== null).map((r) => r.role);

export function ProjectMembers({ repo }: { repo: string }) {
  const t = useT();
  const why = useWhy();
  const locale = useLocale();
  const [data, setData] = useState<Members | null>(null);
  const [view, setView] = useState<View>({ at: "list" });
  const [login, setLogin] = useState("");
  const [readOnly, setReadOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const { pending, confirm } = usePendingConfirm();

  const worded = useCallback((e: unknown) => why(e instanceof ApiError ? e.kind : undefined, boardErrorMessage(e)), [why]);
  const reload = () => {
    setError(null);
    setRound((n) => n + 1);
  };

  useEffect(() => {
    const ac = new AbortController();
    fetchMembers(repo, ac.signal)
      .then((d) => !ac.signal.aborted && setData(d))
      .catch((e: unknown) => !ac.signal.aborted && setError(worded(e)));
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `worded` is new at every render
  }, [repo, round]);
  // Turning sharing on or off changes who « the board » is.
  useEffect(() => {
    const again = () => setRound((n) => n + 1);
    window.addEventListener(MAIN_BRANCH_CHANGED, again);
    return () => window.removeEventListener(MAIN_BRANCH_CHANGED, again);
  }, []);

  async function guard(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(worded(e));
    } finally {
      setBusy(false);
    }
  }
  const back = () => {
    setView({ at: "list" });
    reload();
  };

  const invite = (who: string) =>
    guard(async () => {
      const gesture = await inviteMember({ repo, login: who, on: onGithub(data!.repos), readOnly, lang: locale });
      setView({ at: "sent", login: who, gesture, message: gesture.message ?? null });
    });
  const remove = (preview: MemberRemoval) =>
    guard(async () => {
      const on = preview.repos.filter((r) => (r.ok ? r.state !== "absent" : r.name !== null)).map((r) => r.role);
      setView({ at: "removed", preview, gesture: await removeMember(repo, preview.login, on) });
    });

  const alert = error && (
    <p role="alert" className="text-destructive">
      {error}
    </p>
  );
  const shell = (children: ReactNode) => (
    <section aria-label={t("project.members.title")} className="flex flex-col gap-3 rounded-xl border bg-card p-3.5 text-sm shadow-(--shadow-2)">
      {children}
    </section>
  );
  const retry = (
    <Button size="sm" variant="outline" onClick={reload}>
      {t("project.members.retry")}
    </Button>
  );

  if (!data) return shell(error ? <>{alert}{retry}</> : <p role="status">{t("project.members.loading")}</p>);

  const roleName = (role: RepoRole) => t(`project.members.role.${role}`);
  const failures = (gesture: MemberGesture) => (
    <ul className="flex flex-col gap-1">
      {gesture.results.map((r) => (
        <li key={r.role} className={r.ok ? undefined : "text-destructive"}>
          {`${roleName(r.role)}${r.name ? ` (${r.name})` : ""} : ${r.ok ? t(`project.members.outcome.${r.state}` as MessageKey) : why(r.kind, r.error)}`}
        </li>
      ))}
    </ul>
  );

  if (view.at === "invite") {
    const who = login.trim().replace(/^@/, "");
    const targets = data.repos.filter((r) => r.name !== null);
    const manual = data.repos.filter((r) => r.name === null);
    const canReadOnly = targets.every((r) => r.ok && r.canReadOnly);
    return shell(
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (who) void invite(who);
        }}
      >
        <Heading>{t("project.members.inviteTitle")}</Heading>
        <label className="flex flex-col gap-1">
          <span className="font-medium">{t("project.members.login")}</span>
          <input
            value={login}
            onChange={(e) => {
              setLogin(e.target.value);
              setError(null);
            }}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="h-11 w-full rounded-lg border border-border bg-background px-3 font-mono outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          />
        </label>
        {canReadOnly && (
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} />
            <span>{t("project.members.readOnly")}</span>
          </label>
        )}
        <p className="font-medium">{t("project.members.willHappen")}</p>
        <ul className="list-disc pl-5">
          {targets.map((r) => (
            <li key={r.role}>{t(r.role === "code" ? "project.members.willCode" : "project.members.willBoard", { name: r.name! })}</li>
          ))}
          {manual.map((r) => !r.ok && <li key={r.role}>{`${roleName(r.role)} : ${why(r.kind, r.error)}`}</li>)}
        </ul>
        <Box>
          <p>{t("project.members.warnAgents")}</p>
        </Box>
        {alert}
        <Button type="submit" variant="brand" disabled={busy || !who}>
          {t("project.members.send")}
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={back}>
          {t("project.members.back")}
        </Button>
      </form>,
    );
  }

  if (view.at === "sent") {
    return shell(
      <>
        <Heading>{view.gesture?.state === "partial" ? t("project.members.partial") : t("project.members.sendThis")}</Heading>
        {view.gesture && failures(view.gesture)}
        {view.gesture?.state === "partial" && (
          <Button variant="brand" disabled={busy} onClick={() => void invite(view.login)}>
            {t("project.members.retry")}
          </Button>
        )}
        {view.message ? <ToSend message={view.message} /> : <p>{t("project.members.why.address")}</p>}
        {alert}
        <Button variant="ghost" disabled={busy} onClick={back}>
          {t("project.members.back")}
        </Button>
      </>,
    );
  }

  if (view.at === "remove" || view.at === "removed") {
    const { preview } = view;
    const name = preview.person?.name ?? `@${preview.login}`;
    const done = view.at === "removed" ? view.gesture : null;
    const cuttable = preview.repos.some((r) => (r.ok ? r.canManage && r.state !== "absent" : r.name !== null));
    const { machines, cards } = preview;
    return shell(
      <>
        <Heading>{done ? t(done.state === "done" ? "project.members.removed" : "project.members.removedPartly") : t("project.members.removeTitle", { name })}</Heading>
        {done ? (
          failures(done)
        ) : (
          <>
            <p className="font-medium">{t("project.members.cut")}</p>
            <ul className="list-disc pl-5">
              {preview.repos.map((r) => (
                <li key={r.role}>
                  {`${roleName(r.role)}${r.name ? ` (${r.name})` : ""} : ${
                    !r.ok ? why(r.kind, r.error) : r.state === "absent" ? t("project.members.cut.absent") : !r.canManage ? t("project.members.why.noRight") : t(`project.members.cut.${r.state}`)
                  }`}
                  {r.ok && r.state === "member" && r.privateForksDeleted && <span className="block text-xs">{t("project.members.forks")}</span>}
                  {r.ok && r.organization && <span className="block text-xs">{t("project.members.orgKeeps")}</span>}
                </li>
              ))}
            </ul>
          </>
        )}
        <Box>
          <p className="font-medium">{t("project.members.left")}</p>
          <p>
            {!machines
              ? t("project.members.machines.unread")
              : machines.theirs.length > 0
                ? t("project.members.machines.theirs", { names: machines.theirs.join(", ") })
                : t("project.members.machines.none")}
          </p>
          {machines && machines.unknown.length > 0 && <p>{t("project.members.machines.unknown", { names: machines.unknown.join(", ") })}</p>}
          <Peers />
          {!cards ? (
            <p>{t("project.members.cards.unknown")}</p>
          ) : (
            cards.length > 0 && (
              <>
                <p>{t("project.members.cards.theirs")}</p>
                <ul className="list-disc pl-5">
                  {cards.map((c) => (
                    <li key={c.id}>
                      <Link to={cardPath(c.id)} className="underline underline-offset-4">
                        {c.title}
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )
          )}
          <p>{t("project.members.downloaded")}</p>
        </Box>
        {alert}
        {!done && cuttable && (
          <Button variant="destructive" disabled={busy} onClick={() => void remove(preview)}>
            {t("project.members.removeConfirm")}
          </Button>
        )}
        {done && done.state !== "done" && (
          <Button variant="outline" disabled={busy} onClick={() => void remove(preview)}>
            {t("project.members.retry")}
          </Button>
        )}
        <Button variant="ghost" disabled={busy} onClick={back}>
          {done ? t("project.members.back") : t("project.members.cancel")}
        </Button>
      </>,
    );
  }

  // ── the list ──
  const read = data.repos.filter((r) => r.ok);
  const manages = read.some((r) => r.canManage);
  const others = data.members.filter((m) => !m.self);
  // One line per invited person, whatever the number of repositories.
  const invited = [...data.invitations.reduce((m, i) => m.set(i.login ?? "", [...(m.get(i.login ?? "") ?? []), i]), new Map<string, Members["invitations"]>())];
  const access = (m: Member) => {
    const say = (role: RepoRole) => (role in m.access ? t(m.access[role] ? (RIGHT[m.access[role]] ?? "project.members.right.read") : "project.members.right.none") : t("project.members.right.unknown"));
    return data.separate ? `${roleName("code")} : ${say("code")} · ${roleName("board")} : ${say("board")}` : `${t("project.members.role.both")} : ${say("code")}`;
  };
  const host = (r: MemberRepo) => r.name && `https://github.com/${r.name}`;

  return shell(
    <>
      {manages && (
        <Button
          variant="brand"
          onClick={() => {
            setLogin("");
            setReadOnly(false);
            setError(null);
            setView({ at: "invite" });
          }}
        >
          {t("project.members.invite")}
        </Button>
      )}
      {!data.shared && <Box><p>{t("project.members.notShared")}</p></Box>}
      {data.repos.map(
        (r) =>
          !r.ok && (
            <Box key={r.role}>
              <p>{`${roleName(r.role)} : ${why(r.kind, r.error)}`}</p>
              {r.page && <Away href={r.page}>{t("project.members.openPage")}</Away>}
              {r.kind === "no-right" && host(r) && <Away href={host(r)!}>{t("project.members.openGithub")}</Away>}
              {retry}
            </Box>
          ),
      )}
      {read.some((r) => !r.canManage) && (
        <Box>
          <p>{t("project.members.adminOnly")}</p>
          {read.map((r) => !r.canManage && <Away key={r.role} href={host(r)!}>{t("project.members.openGithub")}</Away>)}
        </Box>
      )}
      {alert}
      {data.members.length > 0 && (
        <ul className="flex flex-col divide-y">
          {data.members.map((m) => (
            <li key={m.login} className="flex items-center justify-between gap-3 py-2">
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium">
                  {m.person?.name ?? `@${m.login}`}
                  {m.self && ` (${t("project.members.you")})`}
                </span>
                {m.person && <span className="truncate text-xs text-muted-foreground">@{m.login}</span>}
                <span className="text-xs">{access(m)}</span>
              </span>
              {manages && !m.self && !m.owner && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  aria-label={t("project.members.removeWho", { name: `@${m.login}` })}
                  onClick={() => void guard(async () => setView({ at: "remove", preview: await checkRemoval(repo, m.login) }))}
                >
                  {t("project.members.remove")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {read.length > 0 && others.length === 0 && invited.length === 0 && <p>{t("project.members.alone")}</p>}
      {invited.length > 0 && (
        <>
          <p className="font-medium">{t("project.members.pending")}</p>
          <ul className="flex flex-col divide-y">
            {invited.map(([who, list]) => (
              <li key={who} className="flex flex-col gap-2 py-2">
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{list[0]!.person?.name ?? (who ? `@${who}` : t("project.members.byEmail"))}</span>
                  <span className="text-xs">
                    {list.map((i) => roleName(i.on)).join(" · ")}
                    {list.some((i) => i.expired) && ` · ${t("project.members.expired")}`}
                  </span>
                </span>
                {manages && who && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      if (!confirm(who)) return;
                      void guard(async () => {
                        const { results, state } = await cancelInvitation(repo, who, list.map((i) => i.on));
                        const failed = results.find((r) => !r.ok);
                        if (state === "partial" && failed && !failed.ok) setError(why(failed.kind, failed.error));
                        setRound((n) => n + 1);
                      });
                    }}
                  >
                    {t(pending === who ? "project.members.cancelInviteSure" : "project.members.cancelInvite")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void guard(async () => setView({ at: "sent", login: "", gesture: null, message: await fetchInviteMessage(repo, locale) }))}>
            {t("project.members.seeMessage")}
          </Button>
        </>
      )}
    </>,
  );
}

function ToSend({ message }: { message: string }) {
  const t = useT();
  const { canCopy, copied, copy } = useCopy();
  return (
    <div className="flex flex-col gap-2">
      <p>{t("project.members.noMail")}</p>
      <p className="select-all whitespace-pre-wrap break-words rounded-lg border bg-background p-2 text-xs">{message}</p>
      <Button variant="brand" disabled={!canCopy} onClick={() => void copy(message)}>
        {t(copied ? "project.members.copied" : "project.members.copy")}
      </Button>
      {typeof navigator.share === "function" && (
        // Dismissing the share sheet rejects: nothing to say about it.
        <Button variant="outline" onClick={() => void navigator.share({ text: message }).catch(() => {})}>
          {t("project.members.share")}
        </Button>
      )}
    </div>
  );
}
