import React from 'react';

interface DotRendererProps {
  cx?: number;
  cy?: number;
  index?: number;
  width?: number;
  height?: number;
}

interface ChartMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export function renderMinMaxDots(
  props: DotRendererProps,
  chartData: { value: number | null }[],
  formatValue: (v: number) => string,
  color: string,
  margins: ChartMargins,
  yAxisWidth: number,
): React.ReactElement | null {
  const { cx, cy, index, width = 300, height = 192 } = props;
  if (cx == null || cy == null || index == null) return null;

  const values = chartData.map(d => d.value).filter((v): v is number => v !== null);
  if (values.length === 0) return null;

  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  if (minVal === maxVal) return null;

  const maxIndex = chartData.findIndex(d => d.value === maxVal);
  const minIndex = chartData.findIndex(d => d.value === minVal);
  if (index !== maxIndex && index !== minIndex) return null;

  const isMax = index === maxIndex;
  const formatted = formatValue(isMax ? maxVal : minVal);

  const leftPlotEdge = margins.left + yAxisWidth;
  const rightPlotEdge = width - margins.right;
  const topPlotEdge = margins.top;
  const bottomPlotEdge = height - margins.bottom - 20;

  const labelBgWidth = Math.max(formatted.length * 8 + 6, 28);
  const halfLabelWidth = labelBgWidth / 2;

  const labelX = Math.max(
    leftPlotEdge + halfLabelWidth,
    Math.min(rightPlotEdge - halfLabelWidth, cx),
  );
  const hClamped = Math.abs(labelX - cx) > 2;

  const OFFSET = 16;
  const EDGE_PAD = 18;
  let labelY: number;
  let showConnector: boolean;

  if (isMax) {
    if (cy - OFFSET < topPlotEdge + EDGE_PAD) {
      labelY = cy + OFFSET;
      showConnector = true;
    } else {
      labelY = cy - OFFSET;
      showConnector = false;
    }
  } else {
    if (cy + OFFSET > bottomPlotEdge - EDGE_PAD) {
      labelY = cy - OFFSET;
      showConnector = true;
    } else {
      labelY = cy + OFFSET;
      showConnector = false;
    }
  }

  if (hClamped) showConnector = true;

  const labelAboveRing = labelY < cy;
  const connectorY1 = labelAboveRing ? cy - 5 : cy + 5;
  const connectorY2 = labelAboveRing ? labelY + 9 : labelY - 9;

  return (
    <g key={`minmax-${index}`}>
      {showConnector && (
        <line
          x1={cx}
          y1={connectorY1}
          x2={cx}
          y2={connectorY2}
          stroke={color}
          strokeWidth={1}
          strokeDasharray="2 2"
          opacity={0.5}
        />
      )}
      <circle cx={cx} cy={cy} r={4} fill="none" stroke={color} strokeWidth={2} />
      <rect
        x={labelX - halfLabelWidth}
        y={labelY - 9}
        width={labelBgWidth}
        height={17}
        fill="hsl(var(--card))"
        rx={2}
      />
      <text
        x={labelX}
        y={labelY}
        textAnchor="middle"
        fontSize={12}
        fontWeight={600}
        fill={color}
        dominantBaseline="middle"
      >
        {formatted}
      </text>
    </g>
  );
}
