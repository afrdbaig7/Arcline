import {
  useState,
  useEffect,
  useCallback,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  Play,
  Pause,
  StepForward,
  RotateCcw,
  SlidersHorizontal,
  ChevronDown,
  Orbit,
} from "lucide-react";
import { type Symbol } from "@repo/terminal";
import {
  agents,
  configuration,
  participants,
  presets,
  scenarios,
  type Simulation,
  type Settings,
  type Scenario,
  type Frame,
  type Agent,
} from "@repo/terminal/simulation";
import { price } from "./chart";
import css from "./lab.module.css";

const shapes: Record<Scenario, string> = {
  normal: "M1 16L8 12L12 14L17 6L23 11L29 8L34 13L42 7L47 9L55 4",
  volatile: "M1 16L7 4L12 18L19 1L26 16L31 8L36 21L43 4L48 13L55 3",
  crash: "M1 4L9 7L17 2L23 5L27 4L33 21L40 17L46 19L55 13",
  shortage:
    "M1 6L10 6L10 10L17 10M22 10L26 10L26 15L32 15M40 16L44 16L44 19L55 19",
  block: "M1 20H10V16H18V13H28V10H36V6H45V3H55",
  recovery: "M1 4L8 12L16 10L24 20L31 18L38 7L45 9L55 2",
};
const descriptions: Record<Agent, string> = {
  maker: "Quotes both sides and restores consumed levels.",
  retail: "Submits small orders in either direction.",
  institution: "Splits larger orders across ticks.",
  momentum: "Follows recent price trends.",
  reversion: "Trades against departures from the opening reference.",
};

type Props = {
  simulation: Simulation;
  asset: Symbol;
  blocked: boolean;
  hasOrders: boolean;
  refresh: Dispatch<SetStateAction<number>>;
  restart: (s: Settings) => void;
};
export default function Lab({
  simulation,
  asset,
  blocked,
  hasOrders,
  refresh,
  restart,
}: Props) {
  const { settings } = simulation;
  const [frame, update] = useState<Frame>();
  const [paused, pause] = useState(false),
    [speed, setSpeed] = useState(1);
  const [editing, edit] = useState(false),
    [details, expand] = useState(false);
  const [invalid, warn] = useState(""),
    [err, fail] = useState("");
  const report = frame?.[asset],
    tick = report?.step ?? 0;
  const done = tick === settings.steps;
  const running = !done && !paused && !blocked && !editing && !err;
  const next = useCallback(async () => {
    try {
      const f = await simulation.next();
      update(f);
      refresh((n) => n + 1);
    } catch (e) {
      fail(e instanceof Error ? e.message : "Simulation halted.");
    }
  }, [simulation, refresh]);
  useEffect(() => {
    if (!running) return;
    // Schedule the next tick only after this one has settled. Do not catch up
    // missed ticks in a burst when a background tab becomes visible again.
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      clearTimeout(timer);
      if (!document.hidden)
        timer = setTimeout(next, tick === 0 ? 80 : 1000 / speed);
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [running, speed, tick, next]);
  function begin(options: Settings) {
    if (
      hasOrders &&
      !window.confirm(
        "Start a new simulation? Your temporary wallet, orders and alerts will reset.",
      )
    )
      return;
    restart(options);
  }
  const label = done
    ? "Complete"
    : err
      ? "Stopped"
      : blocked
        ? "Review paused"
        : editing
          ? "Configuring"
          : paused
            ? "Paused"
            : "Running";
  const progress = (100 * tick) / settings.steps;
  return (
    <section className={css.lab} aria-label="Market simulation">
      <div className={css.row}>
        <div className={css.title}>
          <Orbit size={21} />
          <h2>Market simulation</h2>
          <span className={css.light} data-live={running}>
            {label}
          </span>
        </div>
        <div className={css.controls}>
          <button
            aria-label="Settings"
            aria-pressed={editing}
            onClick={() => {
              warn("");
              edit(!editing);
            }}
            disabled={blocked}
          >
            <SlidersHorizontal size={15} />
            <span>Settings</span>
          </button>
          <select
            aria-label="Playback speed"
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
          >
            {[0.5, 1, 2, 4].map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
          <button
            aria-label="Restart simulation"
            title="Restart simulation"
            onClick={() => begin(settings)}
            disabled={blocked}
          >
            <RotateCcw size={15} />
          </button>
          <button
            aria-label="Step one tick"
            title="Step one tick"
            disabled={done || editing || blocked || !!err}
            onClick={() => {
              pause(true);
              void next();
            }}
          >
            <StepForward size={16} />
          </button>
          <button
            className={css.play}
            disabled={blocked || editing}
            onClick={() => {
              if (done || err) begin(settings);
              else pause(!paused);
            }}
          >
            {running ? (
              <Pause size={14} fill="currentColor" />
            ) : (
              <Play size={14} fill="currentColor" />
            )}
            {done || err ? "Restart" : running ? "Pause" : "Resume"}
          </button>
        </div>
      </div>
      <div className={css.presets}>
        {presets.map((id) => (
          <button
            key={id}
            disabled={blocked}
            aria-pressed={id === settings.scenario}
            title={scenarios[id].detail}
            onClick={() => {
              if (id !== settings.scenario)
                begin({ ...settings, scenario: id });
            }}
          >
            {scenarios[id].name}
            <svg viewBox="0 0 56 24" fill="none" aria-hidden="true">
              <path
                d={shapes[id]}
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </svg>
          </button>
        ))}
      </div>
      {editing && (
        <form
          className={css.config}
          onSubmit={(e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            try {
              begin(
                configuration({
                  ...settings,
                  seed: Number(fields.get("seed")),
                  steps: Number(fields.get("steps")),
                  size: Number(fields.get("size")),
                  enabled: fields.getAll("agent") as Agent[],
                }),
              );
            } catch (e) {
              warn(e instanceof Error ? e.message : "Check the settings.");
            }
          }}
        >
          <div className={css.inputs}>
            <label>
              Random seed
              <input
                name="seed"
                type="number"
                min="1"
                max="2147483647"
                required
                defaultValue={settings.seed}
              />
            </label>
            <label>
              Ticks
              <input
                name="steps"
                type="number"
                min="24"
                max="480"
                required
                defaultValue={settings.steps}
              />
            </label>
            <label>
              Top level units
              <input
                name="size"
                type="number"
                min="5"
                max="40"
                required
                defaultValue={settings.size}
              />
            </label>
          </div>
          <div className={css.checks}>
            {agents.map((a) => (
              <label key={a} title={descriptions[a]}>
                <input
                  type="checkbox"
                  name="agent"
                  value={a}
                  defaultChecked={settings.enabled.includes(a)}
                />
                {participants[a]}
              </label>
            ))}
          </div>
          <div className={css.row}>
            <span>
              A tick advances one simulated minute. Without a maker, supply your
              own limit orders.
            </span>
            <button className={css.play} disabled={blocked}>
              Apply and restart
            </button>
          </div>
          {invalid && <p role="alert">{invalid}</p>}
        </form>
      )}
      <div className={css.row}>
        <div className={css.clock}>
          <b>
            Tick {tick} / {settings.steps}
          </b>
          <div
            role="progressbar"
            aria-label="Run progress"
            aria-valuemin={0}
            aria-valuemax={settings.steps}
            aria-valuenow={tick}
          >
            <i style={{ width: progress + "%" }} />
          </div>
          <span>{report?.phase ?? "Opening"}</span>
        </div>
        <div className={css.metrics}>
          <span>
            {asset} run{" "}
            <b
              style={{
                color: (report?.move ?? 0) < 0 ? "var(--down)" : "var(--up)",
              }}
            >
              {report?.move == null
                ? "—"
                : (report.move > 0 ? "+" : "") + report.move.toFixed(2) + "%"}
            </b>
          </span>
          <span>
            {settings.scenario === "block" ? "Parent order" : "Bot volume"}{" "}
            <b>
              {settings.scenario === "block"
                ? (report?.block ?? 0) + "/300"
                : (report?.units ?? 0)}
            </b>
          </span>
          <button aria-expanded={details} onClick={() => expand(!details)}>
            {settings.enabled.length}{" "}
            {settings.enabled.length === 1 ? "agent" : "agents"}{" "}
            <ChevronDown size={14} />
          </button>
        </div>
      </div>
      {details && (
        <>
          <div className={css.caption}>
            {scenarios[settings.scenario].detail} Seed {settings.seed} · Quote
            reference ₹{price(report?.reference)} · {report?.fills ?? 0} bot
            fills
          </div>
          <div className={css.agents}>
            {agents.map((a) => {
              const agent = report?.stats[a],
                enabled = settings.enabled.includes(a);
              return (
                <div key={a} data-active={enabled}>
                  <strong>{participants[a]}</strong>
                  <p>{descriptions[a]}</p>
                  <b>{enabled ? (agent?.last ?? "Waiting") : "Off"}</b>
                  {enabled && (
                    <small>
                      {agent?.orders ?? 0} orders ·{" "}
                      {a === "maker"
                        ? (report?.withdrawals ?? 0) + " cancels"
                        : (agent?.filled ?? 0) + " filled"}{" "}
                      · {agent?.rejected ?? 0} rejected
                    </small>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
      {err && <p role="alert">{err}</p>}
    </section>
  );
}
