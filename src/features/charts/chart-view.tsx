"use client";
import { BarChart, LineChart, PieChart, ScatterChart } from "echarts/charts";
import { AriaComponent, GridComponent, LegendComponent, TooltipComponent } from "echarts/components";
import { init, use as register, type EChartsCoreOption, type EChartsType } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";
import { useResolvedTheme } from "@/components/theme";
import type { Bucket, ChartData, ChartType } from "@/shared/chart";
import { formatCompact, formatNumber } from "@/shared/format";
import { token } from "./theme-colors";

register([BarChart, LineChart, PieChart, ScatterChart, AriaComponent, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

const FONT = '"Instrument Sans Variable", ui-sans-serif, system-ui, sans-serif';
const precise = new Intl.NumberFormat("en", { maximumFractionDigits: 4 });
const month = new Intl.DateTimeFormat("en", { month: "short", year: "numeric", timeZone: "UTC" });
const day = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** "2025-03-01" reads as "Mar 2025" for months and "Q1 2025" for quarters. */
export function timeLabel(value: string, bucket: Bucket | undefined): string {
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  if (bucket === "year") return String(date.getUTCFullYear());
  if (bucket === "quarter") return `Q${Math.floor(date.getUTCMonth() / 3) + 1} ${date.getUTCFullYear()}`;
  if (bucket === "month") return month.format(date);
  if (bucket === "hour") return `${day.format(date)}, ${value.slice(11, 16)}`;
  return day.format(date);
}

export type ChartMeta = { type: ChartType; bucket?: Bucket; stacked: boolean; xName: string; valueName: string };
type TipRow = { color: string | null; name: string; value: string };

/** Built from DOM nodes, never HTML strings: labels come from the database and can contain anything. */
function tip(title: string, rows: TipRow[]): HTMLElement {
  const root = document.createElement("div");
  root.style.cssText = "min-width:120px;max-width:280px";
  const head = root.appendChild(document.createElement("div"));
  head.textContent = title;
  head.style.cssText = `font-weight:600;color:${token("--ink")};margin-bottom:4px;overflow:hidden;text-overflow:ellipsis`;
  for (const r of rows) {
    const line = root.appendChild(document.createElement("div"));
    line.style.cssText = `display:flex;align-items:center;gap:8px;color:${token("--ink-2")};line-height:20px`;
    if (r.color) line.appendChild(document.createElement("span")).style.cssText = `width:8px;height:8px;border-radius:2px;flex:none;background:${r.color}`;
    const name = line.appendChild(document.createElement("span"));
    name.textContent = r.name;
    name.style.cssText = "overflow:hidden;text-overflow:ellipsis";
    const value = line.appendChild(document.createElement("span"));
    value.textContent = r.value;
    value.style.cssText = `margin-left:auto;padding-left:16px;font-variant-numeric:tabular-nums;color:${token("--ink")}`;
  }
  return root;
}

export function buildOption(data: ChartData, meta: ChartMeta, width: number, calm: boolean): EChartsCoreOption {
  const ink = token("--ink"), ink2 = token("--ink-2"), ink3 = token("--ink-3"), line = token("--line"), strong = token("--line-strong"), panel = token("--panel"), raised = token("--raised");
  const palette = [1, 2, 3, 4, 5, 6].map((n) => token(`--series-${n}`));
  const colorOf = (name: string, i: number) => (name === "Other" ? token("--series-other") : palette[i % palette.length]);
  const small = width < 560;
  const text = { fontFamily: FONT, fontSize: 12, color: ink2 };
  const base: EChartsCoreOption = {
    animation: !calm, animationDuration: 520, animationDurationUpdate: 380, animationEasing: "cubicOut", animationEasingUpdate: "cubicOut",
    textStyle: text, aria: { enabled: false },
    tooltip: { backgroundColor: raised, borderWidth: 0, padding: [9, 11], textStyle: { ...text, color: ink }, extraCssText: "border-radius:9px;box-shadow:var(--shadow-pop)", confine: true, transitionDuration: calm ? 0 : 0.12 },
  };
  const valueAxis = (name: string, extra = {}) => ({
    type: "value", name, nameLocation: "end", nameGap: 14, nameTextStyle: { ...text, color: ink3, align: "left" }, axisLine: { show: false }, axisTick: { show: false },
    axisLabel: { ...text, color: ink3, formatter: (v: number) => formatCompact(v) }, splitLine: { lineStyle: { color: line, width: 1 } }, ...extra,
  });
  const legend = (names: string[]) => (names.length > 1 ? { type: "scroll", bottom: 0, left: 0, itemWidth: 10, itemHeight: 10, itemGap: 18, icon: "roundRect", textStyle: { ...text, color: ink2 }, pageIconColor: ink2, pageTextStyle: text, data: names, formatter: (n: string) => (n.length > 28 ? `${n.slice(0, 27)}…` : n) } : undefined);

  if (data.kind === "bins") {
    const label = (n: number) => (Math.abs(n) >= 1000 ? formatCompact(Math.round(n)) : precise.format(Number(n.toPrecision(4))));
    return {
      ...base, grid: { top: 34, left: 4, right: 14, bottom: 30, containLabel: true },
      tooltip: { ...(base.tooltip as object), trigger: "axis", axisPointer: { type: "shadow", shadowStyle: { color: token("--hover") } }, formatter: (p: { dataIndex: number }[]) => { const b = data.bins[p[0].dataIndex]; return tip(`${label(b.low)} to ${label(b.high)}`, [{ color: null, name: "Rows", value: formatNumber(b.value) }]); } },
      xAxis: { type: "category", data: data.bins.map((b) => label(b.low)), name: meta.xName, nameLocation: "middle", nameGap: 30, nameTextStyle: { ...text, color: ink3 }, axisLine: { lineStyle: { color: strong } }, axisTick: { show: false }, axisLabel: { ...text, color: ink3, hideOverlap: true } },
      yAxis: valueAxis("Rows"),
      series: [{ type: "bar", data: data.bins.map((b) => b.value), barCategoryGap: 2, itemStyle: { color: palette[0], borderRadius: [3, 3, 0, 0] }, emphasis: { itemStyle: { color: palette[0], opacity: 0.8 } } }],
    };
  }

  if (data.kind === "points") {
    const names = data.series.map((s) => s.name).filter(Boolean);
    return {
      ...base, legend: legend(names), grid: { top: 34, left: 4, right: 22, bottom: names.length > 1 ? 62 : 30, containLabel: true },
      tooltip: { ...(base.tooltip as object), trigger: "item", formatter: (p: { seriesName: string; color: string; data: [number | string, number] }) => tip(p.seriesName && names.length ? p.seriesName : "Row", [{ color: null, name: meta.xName, value: typeof p.data[0] === "number" ? precise.format(p.data[0]) : p.data[0].slice(0, 16) }, { color: null, name: meta.valueName, value: precise.format(p.data[1]) }]) },
      xAxis: { ...valueAxis(meta.xName, { nameLocation: "middle", nameGap: 30, nameTextStyle: { ...text, color: ink3 } }), type: data.time ? "time" : "value", scale: true, axisLabel: { ...text, color: ink3, hideOverlap: true, ...(data.time ? {} : { formatter: (v: number) => formatCompact(v) }) }, axisLine: { show: true, lineStyle: { color: strong } } },
      yAxis: valueAxis(meta.valueName, { scale: true }),
      series: data.series.map((s, i) => ({ type: "scatter", name: s.name, data: s.points, symbolSize: s.points.length > 600 ? 6 : 8, itemStyle: { color: colorOf(s.name, i), opacity: 0.62, borderColor: panel, borderWidth: 1 }, emphasis: { itemStyle: { opacity: 1 } }, large: s.points.length > 4000 })),
    };
  }

  const shown = data.time ? data.labels.map((l) => timeLabel(l, meta.bucket)) : data.labels;
  if (meta.type === "pie" || meta.type === "donut") {
    const values = data.series[0].values;
    const total = values.reduce<number>((n, v) => n + (v ?? 0), 0);
    const share = (v: number) => `${((v / total) * 100).toFixed(v / total < 0.1 ? 1 : 0)}%`;
    return {
      ...base,
      tooltip: { ...(base.tooltip as object), trigger: "item", formatter: (p: { name: string; value: number; color: string }) => tip(p.name, [{ color: p.color, name: meta.valueName, value: precise.format(p.value) }, { color: null, name: "Share", value: share(p.value) }]) },
      legend: small ? { ...legend(["a", "b"]), data: shown } : undefined,
      series: [{
        type: "pie", radius: meta.type === "donut" ? ["50%", "74%"] : ["0%", "74%"], center: ["50%", small ? "44%" : "50%"], startAngle: 90, minShowLabelAngle: 4,
        itemStyle: { borderColor: panel, borderWidth: 2, borderRadius: 4 },
        label: small ? { show: false } : { formatter: (p: { name: string; value: number }) => `{n|${p.name.length > 24 ? `${p.name.slice(0, 23)}…` : p.name}}\n{v|${share(p.value)}, ${formatCompact(p.value)}}`, rich: { n: { ...text, color: ink, fontWeight: 600, lineHeight: 18 }, v: { ...text, color: ink3, lineHeight: 16 } } },
        labelLine: { length: 14, length2: 12, lineStyle: { color: strong } }, emphasis: { scaleSize: 4 },
        data: shown.map((name, i) => ({ name, value: values[i], itemStyle: { color: colorOf(name, i) } })),
      }],
    };
  }

  const names = data.series.map((s) => s.name).filter(Boolean);
  const longest = Math.max(0, ...shown.map((l) => l.length));
  // Long names read better along a row than squeezed under a column.
  const flat = meta.type === "bar" && !data.time && ((longest * 6.6 + 14) * shown.length > width - 60 || longest > 16);
  const category = {
    type: "category", data: shown, inverse: flat, axisLine: { lineStyle: { color: strong } }, axisTick: { show: false }, boundaryGap: meta.type === "bar",
    axisLabel: { ...text, color: flat ? ink2 : ink3, hideOverlap: true, ...(flat ? { width: small ? 96 : 180, overflow: "truncate" } : {}) },
  };
  const value = valueAxis(meta.valueName, flat ? { name: "", position: "top" } : {});
  const last = data.series.length - 1;
  // A stacked group that is still at zero has no band, so it shouldn't draw an outline either.
  const quiet = (v: (number | null)[]) => v.map((n, i) => (n === 0 && !v[i - 1] && !v[i + 1] ? null : n));
  return {
    ...base, legend: legend(names),
    grid: { top: flat ? 8 : 34, left: 4, right: 18, bottom: names.length > 1 ? 38 : 6, containLabel: true },
    tooltip: {
      ...(base.tooltip as object), trigger: "axis", axisPointer: meta.type === "bar" ? { type: "shadow", shadowStyle: { color: token("--hover") } } : { type: "line", lineStyle: { color: strong, width: 1 } },
      formatter: (p: { dataIndex: number; seriesIndex: number }[]) => {
        const i = p[0].dataIndex;
        const rows = data.series.map((s, k) => ({ color: names.length ? colorOf(s.name, k) : null, name: s.name || meta.valueName, value: s.values[i] })).filter((r) => r.value !== null && (names.length === 0 || r.value !== 0));
        const sum = rows.reduce((n, r) => n + (r.value ?? 0), 0);
        return tip(shown[i], [...rows.map((r) => ({ ...r, value: precise.format(r.value!) })), ...(meta.stacked && rows.length > 1 ? [{ color: null, name: "Total", value: precise.format(sum) }] : [])]);
      },
    },
    xAxis: flat ? value : category,
    yAxis: flat ? category : value,
    series: data.series.map((s, i) => {
      const color = colorOf(s.name, i);
      if (meta.type === "bar") {
        const top = !meta.stacked || i === last;
        return { type: "bar", name: s.name, data: s.values, stack: meta.stacked ? "all" : undefined, barMaxWidth: flat ? 20 : 28, barMinHeight: 1, barGap: "8%", itemStyle: { color, borderRadius: top ? (flat ? [0, 4, 4, 0] : [4, 4, 0, 0]) : 0, borderColor: panel, borderWidth: meta.stacked && data.series.length > 1 ? 1 : 0 }, emphasis: { focus: names.length > 1 ? "series" : "none", itemStyle: { color, opacity: 0.85 } }, blur: { itemStyle: { opacity: 0.25 } } };
      }
      return {
        type: "line", name: s.name, data: meta.stacked && data.series.length > 1 ? quiet(s.values) : s.values, stack: meta.stacked ? "all" : undefined, symbol: "circle", symbolSize: 7, showSymbol: s.values.length === 1, lineStyle: { width: 2, color }, itemStyle: { color, borderColor: panel, borderWidth: 2 }, smooth: false, connectNulls: false,
        areaStyle: meta.type === "area" ? { color, opacity: meta.stacked && data.series.length > 1 ? 0.3 : 0.14 } : undefined, emphasis: { focus: names.length > 1 ? "series" : "none", lineStyle: { width: 2 } }, sampling: s.values.length > 2000 ? "lttb" : undefined,
      };
    }),
  };
}

export function ChartView({ data, meta, label, chartRef }: { data: ChartData; meta: ChartMeta; label: string; chartRef?: React.RefObject<EChartsType | null> }) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<EChartsType | null>(null);
  const calm = useReducedMotion() ?? false;
  const theme = useResolvedTheme();
  const latest = useRef({ data, meta, calm });
  useEffect(() => { latest.current = { data, meta, calm }; });

  useEffect(() => {
    const el = host.current!;
    const instance = init(el, null, { renderer: "canvas" });
    chart.current = instance;
    if (chartRef) chartRef.current = instance;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      instance.resize();
      // Layout choices depend on width, so rebuild when it changes for real.
      if (Math.abs(el.clientWidth - width) > 24) { width = el.clientWidth; const l = latest.current; instance.setOption({ ...buildOption(l.data, l.meta, width, true) }, true); }
    });
    observer.observe(el);
    return () => { observer.disconnect(); instance.dispose(); chart.current = null; if (chartRef) chartRef.current = null; };
  }, [chartRef]);

  useEffect(() => {
    const draw = () => chart.current?.setOption(buildOption(data, meta, host.current!.clientWidth, calm), true);
    draw();
    // Canvas text is measured with whatever font is ready, so redraw once ours is.
    if (!document.fonts.check(`12px ${FONT}`)) void document.fonts.ready.then(draw);
  }, [data, meta, calm, theme]);

  return <div ref={host} role="img" aria-label={label} className="h-full w-full" />;
}
