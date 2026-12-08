import { ColorType, createChart, LineStyle } from "lightweight-charts";
import type { IPriceLine, SeriesMarker, UTCTimestamp } from "lightweight-charts";
import type { Bar } from "./phoenix";

export interface Line {
  price: number;
  title: string;
  color: string;
}

export interface Mark {
  time: number;
  text: string;
  color: string;
  above: boolean;
}

export interface PriceChart {
  setBars(bars: Bar[]): void;
  setLines(lines: Line[]): void;
  setMarks(marks: Mark[]): void;
  /** Next setBars re-fits the visible range (used when the market changes). */
  reset(): void;
}

export function createPriceChart(el: HTMLElement, onPick: (time: number) => void): PriceChart {
  const chart = createChart(el, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: "transparent" },
      textColor: "#7C8496",
      attributionLogo: false,
      fontSize: 12,
      fontFamily: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'JetBrains Mono', monospace",
    },
    grid: {
      vertLines: { color: "rgba(233, 228, 214, 0.05)" },
      horzLines: { color: "rgba(233, 228, 214, 0.05)" },
    },
    crosshair: {
      vertLine: { color: "rgba(142, 155, 255, 0.35)" },
      horzLine: { color: "rgba(142, 155, 255, 0.35)" },
    },
    timeScale: {
      timeVisible: true,
      secondsVisible: false,
      borderColor: "rgba(233, 228, 214, 0.11)",
    },
    rightPriceScale: {
      borderColor: "rgba(233, 228, 214, 0.11)",
    },
  });

  const series = chart.addCandlestickSeries({
    upColor: "#3fcf9a",
    downColor: "#ff6b6b",
    wickUpColor: "#3fcf9a",
    wickDownColor: "#ff6b6b",
    borderVisible: false,
  });

  let lines: IPriceLine[] = [];
  let first = true;

  chart.subscribeClick((param) => {
    if (typeof param.time === "number") onPick(param.time);
  });

  // Ensure chart resizes cleanly when switching from a hidden [data-view] tab.
  window.addEventListener("resize", () => {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      chart.resize(Math.floor(rect.width), Math.floor(rect.height));
    }
  });

  return {
    reset() {
      first = true;
    },
    setBars(bars) {
      series.setData(
        bars.map((b) => ({
          time: b.time as UTCTimestamp,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
        })),
      );
      if (first && bars.length > 0) {
        chart.timeScale().setVisibleLogicalRange({ from: bars.length - 120, to: bars.length + 4 });
        first = false;
      }
    },
    setLines(next) {
      lines.forEach((l) => series.removePriceLine(l));
      // The entry sits on the last price, so only the two exit levels keep an axis tag.
      series.applyOptions({ lastValueVisible: next.length === 0 });
      lines = next.map((l) =>
        series.createPriceLine({
          price: l.price,
          title: l.title,
          color: l.color,
          lineStyle: LineStyle.Dashed,
          lineWidth: 1,
          axisLabelVisible: l.title !== "Entry",
        }),
      );
    },
    setMarks(marks) {
      const markers: SeriesMarker<UTCTimestamp>[] = marks.map((m) => ({
        time: m.time as UTCTimestamp,
        position: m.text === "Start" || !m.above ? "belowBar" : "aboveBar",
        shape: m.text === "Start" || !m.above ? "arrowUp" : "arrowDown",
        color: m.color,
        text: m.text === "Start" ? "" : m.text,
      }));
      series.setMarkers(markers.sort((a, b) => a.time - b.time));
    },
  };
}
