import { useId, type ReactNode } from "react";
import { cn } from "@/lib/ui/cn";
import { labelStep, linePath, niceScale, pointX, round, scaleY, type ChartDatum } from "@/lib/ui/chart";

export type { ChartDatum } from "@/lib/ui/chart";

export type ChartProps = {
  /** Titel des Diagramms (sichtbar und als Name fuer Screenreader). */
  title: string;
  /** Kurzbeschreibung der Aussage, z. B. "Umsatz der letzten 30 Tage". */
  description?: string;
  data: ChartDatum[];
  /**
   * Formatiert Achsen- und Tabellenwerte, z. B. (v) => formatMoney(v, "de").
   * Funktions-Prop: Diagramm in Server Components oder Client Components verwenden, nicht ueber die Grenze reichen.
   */
  formatValue?: (value: number) => string;
  /** Spaltenueberschriften der Datentabelle. */
  labelHeader?: string;
  valueHeader?: string;
  /** Beschriftung des Aufklappers mit der Datentabelle; Shop: t("a11y.dataTable"). */
  tableLabel?: string;
  /** Text, wenn keine Daten vorliegen. */
  emptyLabel?: string;
  /** Hoehe der Zeichenflaeche in SVG-Einheiten (Breite: 640). */
  height?: number;
  className?: string;
};

const WIDTH = 640;
const MARGIN = { top: 12, right: 12, bottom: 28, left: 64 };

type Frame = {
  plotWidth: number;
  plotHeight: number;
  scale: ReturnType<typeof niceScale>;
  zeroY: number;
};

function frameFor(data: ChartDatum[], height: number): Frame {
  const values = data.map((d) => d.value);
  const scale = niceScale(Math.min(...values), Math.max(...values));
  const plotWidth = WIDTH - MARGIN.left - MARGIN.right;
  const plotHeight = height - MARGIN.top - MARGIN.bottom;
  return { plotWidth, plotHeight, scale, zeroY: scaleY(0, scale, MARGIN.top, plotHeight) };
}

function Axes({ frame, data, format, xAt }: { frame: Frame; data: ChartDatum[]; format: (value: number) => string; xAt: (index: number) => number }) {
  const step = labelStep(data.length, 8);
  return (
    <g aria-hidden="true" className="text-subtle">
      {frame.scale.ticks.map((tick) => {
        const y = round(scaleY(tick, frame.scale, MARGIN.top, frame.plotHeight));
        return (
          <g key={tick}>
            <line x1={MARGIN.left} x2={WIDTH - MARGIN.right} y1={y} y2={y} stroke="var(--border)" strokeWidth={1} strokeDasharray={tick === 0 ? undefined : "3 4"} />
            <text x={MARGIN.left - 8} y={y} textAnchor="end" dominantBaseline="middle" fontSize={11} fill="currentColor">
              {format(tick)}
            </text>
          </g>
        );
      })}
      {data.map((datum, index) =>
        index % step === 0 ? (
          <text key={index} x={round(xAt(index))} y={MARGIN.top + frame.plotHeight + 18} textAnchor="middle" fontSize={11} fill="currentColor">
            {datum.label}
          </text>
        ) : null,
      )}
    </g>
  );
}

function ChartFigure({
  title,
  description,
  data,
  formatValue,
  labelHeader = "Zeitraum",
  valueHeader = "Wert",
  tableLabel = "Daten als Tabelle",
  emptyLabel = "Keine Daten für diesen Zeitraum.",
  height = 240,
  className,
  render,
}: ChartProps & { render: (frame: Frame, format: (value: number) => string) => ReactNode }) {
  const titleId = useId();
  const descriptionId = useId();
  const format = formatValue ?? ((value: number) => String(value));

  return (
    <figure className={cn("flex flex-col gap-3", className)}>
      <figcaption className="flex flex-col gap-0.5">
        <span id={titleId} className="text-sm font-semibold text-foreground">
          {title}
        </span>
        {description ? (
          <span id={descriptionId} className="text-sm text-muted-foreground">
            {description}
          </span>
        ) : null}
      </figcaption>
      {data.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">{emptyLabel}</p>
      ) : (
        <>
          <svg
            viewBox={`0 0 ${WIDTH} ${height}`}
            role="img"
            aria-labelledby={titleId}
            aria-describedby={description ? descriptionId : undefined}
            className="h-auto w-full text-accent"
            preserveAspectRatio="xMidYMid meet"
          >
            {render(frameFor(data, height), format)}
          </svg>
          {/* Gleichwertige Alternative zur Grafik: dieselben Werte als Tabelle. */}
          <details className="text-sm">
            <summary className="w-fit rounded-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">{tableLabel}</summary>
            <div className="mt-3 max-h-72 overflow-auto rounded-lg border border-border">
              <table className="w-full border-collapse text-left">
                <caption className="sr-only">{title}</caption>
                <thead className="bg-muted/60 text-xs text-muted-foreground uppercase">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-semibold">
                      {labelHeader}
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-semibold">
                      {valueHeader}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((datum, index) => (
                    <tr key={index} className="border-t border-border">
                      <th scope="row" className="px-3 py-2 font-normal text-foreground">
                        {datum.label}
                      </th>
                      <td className="px-3 py-2 text-right text-foreground">{format(datum.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </figure>
  );
}

/** Liniendiagramm fuer Zeitreihen (z. B. Umsatz je Tag). Ohne Client-JavaScript; Werte zusaetzlich als Tabelle. */
export function LineChart(props: ChartProps) {
  const { data } = props;
  return (
    <ChartFigure
      {...props}
      render={(frame, format) => {
        const xAt = (index: number) => pointX(index, data.length, MARGIN.left, frame.plotWidth);
        const points = data.map((datum, index) => ({
          x: xAt(index),
          y: scaleY(datum.value, frame.scale, MARGIN.top, frame.plotHeight),
        }));
        const first = points[0];
        const last = points[points.length - 1];
        const line = linePath(points);
        const area = first && last ? `${line} L${round(last.x)} ${round(frame.zeroY)} L${round(first.x)} ${round(frame.zeroY)} Z` : "";
        return (
          <>
            <Axes frame={frame} data={data} format={format} xAt={xAt} />
            {points.length > 1 ? <path d={area} fill="currentColor" opacity={0.1} /> : null}
            {points.length > 1 ? (
              <path d={line} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            ) : null}
            {points.map((point, index) => {
              const datum = data[index];
              return (
                <circle key={index} cx={round(point.x)} cy={round(point.y)} r={data.length > 40 ? 1.5 : 3} fill="var(--surface)" stroke="currentColor" strokeWidth={2}>
                  {datum ? <title>{`${datum.label}: ${format(datum.value)}`}</title> : null}
                </circle>
              );
            })}
          </>
        );
      }}
    />
  );
}

/** Balkendiagramm (z. B. Umsatz je Monat oder je Land). Negative Werte zeigen von der Nulllinie nach unten. */
export function BarChart(props: ChartProps) {
  const { data } = props;
  return (
    <ChartFigure
      {...props}
      render={(frame, format) => {
        const band = frame.plotWidth / data.length;
        const barWidth = Math.max(2, Math.min(48, band * 0.64));
        const xAt = (index: number) => MARGIN.left + band * index + band / 2;
        return (
          <>
            <Axes frame={frame} data={data} format={format} xAt={xAt} />
            {data.map((datum, index) => {
              const y = scaleY(datum.value, frame.scale, MARGIN.top, frame.plotHeight);
              const top = Math.min(y, frame.zeroY);
              const barHeight = Math.max(datum.value === 0 ? 0 : 1, Math.abs(frame.zeroY - y));
              return (
                <rect
                  key={index}
                  x={round(xAt(index) - barWidth / 2)}
                  y={round(top)}
                  width={round(barWidth)}
                  height={round(barHeight)}
                  rx={Math.min(3, barWidth / 2)}
                  fill={datum.value < 0 ? "var(--danger)" : "currentColor"}
                >
                  <title>{`${datum.label}: ${format(datum.value)}`}</title>
                </rect>
              );
            })}
          </>
        );
      }}
    />
  );
}
