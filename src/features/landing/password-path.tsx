import { Database, Laptop, ServerCog } from "lucide-react";
import { Fragment } from "react";
import { BRAND } from "@/shared/brand";

const STOPS = [
  { icon: Laptop, title: "Your browser", text: "Shows the rows you open. It sends the password once, when you save a connection, and never gets it back." },
  { icon: ServerCog, title: `The ${BRAND.name} server`, text: "Encrypts the password, checks every request, and sets the time and row limits." },
  { icon: Database, title: "Your database", text: "Sees a handful of connections from one server, reading only unless you say otherwise." },
];
const WIRES = ["Signed-in requests", "Read-only transactions"];

/** Who talks to whom, and what each side holds. */
export function PasswordPath() {
  return (
    <ol className="mt-12 grid lg:grid-cols-[1fr_9rem_1fr_9rem_1fr] lg:items-start">
      {STOPS.map(({ icon: Icon, title, text }, i) => (
        <Fragment key={title}>
          <li className="flex gap-4 lg:flex-col">
            <span className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-raised text-verdigris shadow-[0_0_0_1px_var(--line-strong),var(--shadow-lift)]"><Icon className="size-6" aria-hidden /></span>
            <div><h3 className="text-lg font-semibold">{title}</h3><p className="mt-1 max-w-[36ch] text-pretty text-base text-ink-2">{text}</p></div>
          </li>
          {i < WIRES.length && (
            <li aria-hidden className="relative ml-7 h-14 lg:mx-3 lg:h-14">
              <svg className="absolute left-0 top-0 h-full w-0.5 overflow-visible lg:hidden"><line x1="0" y1="4" x2="0" y2="52" stroke="var(--verdigris)" strokeWidth="1.75" strokeDasharray="6 4" className="animate-[edge-flow_1.1s_linear_infinite]" /></svg>
              <svg className="absolute inset-x-0 top-1/2 h-0.5 w-full overflow-visible max-lg:hidden"><line x1="0" y1="0" x2="100%" y2="0" stroke="var(--verdigris)" strokeWidth="1.75" strokeDasharray="6 4" className="animate-[edge-flow_1.1s_linear_infinite]" /></svg>
              <span className="absolute left-6 top-1/2 -translate-y-1/2 whitespace-nowrap text-xs text-ink-2 lg:inset-x-0 lg:top-[calc(50%+0.6rem)] lg:translate-y-0 lg:whitespace-normal lg:text-center">{WIRES[i]}</span>
            </li>
          )}
        </Fragment>
      ))}
    </ol>
  );
}
