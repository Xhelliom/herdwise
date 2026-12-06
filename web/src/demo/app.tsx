import { App } from "@/App";
import { useT } from "@/i18n";
import { INSTALL_URL } from "./handlers";

/** The app as installed, with a discreet banner — straddling the tab bar's edge — saying none of it is real. */
export function DemoApp() {
  const t = useT();
  return (
    <>
      <App />
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(3.5rem+0.875rem+1px+env(safe-area-inset-bottom)-7px)] z-[100] flex justify-center lg:bottom-3">
        <p className="pointer-events-auto rounded-full bg-foreground/80 px-2 text-[10px] leading-[14px] text-background">
          {t("demo.banner")} ·{" "}
          <a href={INSTALL_URL} target="_blank" rel="noopener" className="font-medium underline">
            {t("demo.install")}
          </a>
        </p>
      </div>
    </>
  );
}
