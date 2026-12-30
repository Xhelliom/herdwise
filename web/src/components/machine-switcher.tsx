import { useEffect, useState } from "react";
import { ExternalLink, Server } from "lucide-react";

import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { BottomSheet } from "@/components/ui/sheet";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cachedMachine, cachedPeers, cachedPeerTest, onPeerCacheClear, type PeersView, type TestResult } from "@/lib/peers";

// The header's machine switcher (decision 77740d3b §1): this machine's short name (else its full one), and a menu of it plus
// the peers it drives (peers.toml), each with a reachable dot. Picking a peer OPENS that Collie at its
// own address — its UI is never proxied through this bridge. Reachability is « Tester la connexion »
// (#185) run on opening the menu, through a short cache: no loop. Nothing renders unless a machine is
// linked, either way.
/** `menu`: a row of a « ⋯ » menu (the project page on a phone) instead of the header's button.
 *  `onPhone` false: that screen keeps the bare icon off a phone's header — a short name stays. */
export function MachineSwitcher({ variant = "header", onPhone = true }: { variant?: "header" | "menu"; onPhone?: boolean }) {
  const t = useT();
  const [view, setView] = useState<PeersView | null>(null);
  const [shortName, setShortName] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () => {
      cachedPeers()
        .then((v) => live && setView(v))
        .catch(() => {}); // no switcher is the honest fallback: the header must not fail over it
      cachedMachine()
        .then((m) => live && setShortName(m.shortName))
        .catch(() => {});
    };
    load();
    const off = onPeerCacheClear(load);
    return () => {
      live = false;
      off();
    };
  }, []);

  if (!view || view.outbound.length + view.inbound.length === 0) return null;
  const label = shortName || view.name;
  // A screen with a crowded phone header: the short name alone, small and capped, so the title keeps room.
  const compact = !onPhone && shortName !== "";
  return (
    <>
      {variant === "menu" ? (
        <button
          type="button"
          role="menuitem"
          onClick={() => setOpen(true)}
          aria-label={t("machines.label", { name: label })}
          className="flex h-10 items-center gap-2.5 rounded-lg px-3 text-left font-medium hover:bg-muted/60"
        >
          <Server className="size-4 text-muted-foreground" />
          <span className="min-w-0 truncate">{label}</span>
        </button>
      ) : (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t("machines.label", { name: label })}
        className={cn(
          "flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground active:bg-muted",
          !onPhone && !shortName && "max-sm:hidden",
          compact && "max-sm:min-w-0 max-sm:px-0.5",
        )}
      >
        <Server className={cn("size-[18px]", compact && "max-sm:hidden")} />
        <span className={cn("max-w-32 truncate text-sm", !shortName && "hidden sm:inline", compact && "max-sm:max-w-20 max-sm:text-xs")}>{label}</span>
      </button>
      )}
      <BottomSheet open={open} onClose={() => setOpen(false)} title={t("machines.title")}>
        {open && <MachineList view={view} />}
      </BottomSheet>
    </>
  );
}

/** Mounted only while the menu is open, so the tests run on opening and not before. */
function MachineList({ view }: { view: PeersView }) {
  const t = useT();
  const [tests, setTests] = useState<Record<string, TestResult | "failed">>({});
  // An installed PWA has no tabs: a new window there leaves the app, so it navigates in place.
  const standalone = useMediaQuery("(display-mode: standalone)");
  useEffect(() => {
    let live = true;
    for (const p of view.outbound)
      cachedPeerTest(p.name)
        .then((r) => live && setTests((s) => ({ ...s, [p.name]: r })))
        .catch(() => live && setTests((s) => ({ ...s, [p.name]: "failed" })));
    return () => {
      live = false;
    };
  }, [view]);

  return (
    <ul className="flex flex-col gap-1 py-2">
      <li className="flex items-center gap-3 rounded-sm bg-brand/16 px-3 py-3">
        <Dot state="up" />
        <span className="min-w-0 flex-1 truncate font-semibold text-brand">{view.name}</span>
        <span className="text-xs text-muted-foreground">{t("machines.this")}</span>
      </li>
      {view.outbound.map((p) => {
        const r = tests[p.name];
        const state = r === undefined ? "pending" : r !== "failed" && r.state === "ok" ? "up" : "down";
        return (
          <li key={p.name}>
            <a
              href={p.url}
              {...(standalone ? {} : { target: "_blank", rel: "noopener noreferrer" })}
              className="flex items-center gap-3 rounded-sm px-3 py-3 transition-colors hover:bg-muted/60 active:bg-muted"
            >
              <Dot state={state} />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{p.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {t(`machines.${state}`)} · {p.url}
                </span>
              </span>
              <ExternalLink className="size-4 shrink-0 text-muted-foreground" />
            </a>
          </li>
        );
      })}
    </ul>
  );
}

function Dot({ state }: { state: "up" | "down" | "pending" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-2.5 shrink-0 rounded-full",
        state === "up" ? "bg-status-done" : state === "down" ? "bg-destructive" : "animate-pulse bg-muted-foreground/40",
      )}
    />
  );
}
