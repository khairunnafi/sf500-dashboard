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

  const halfLabelWidth = Math.max(formatted.length * 8 + 6, 28) / 2;

  const labelX = Math.max(
    leftPlotEdge + halfLabelWidth,
    Math.min(rightPlotEdge - halfLabelWidth, cx),
  );

  const OFFSET = 20;
  const EDGE_PAD = 18;
  const labelY = isMax
    ? (cy - OFFSET < topPlotEdge + EDGE_PAD ? cy + OFFSET : cy - OFFSET)
    : (cy + OFFSET > bottomPlotEdge - EDGE_PAD ? cy - OFFSET : cy + OFFSET);

  return (
    <text
      key={`minmax-${index}`}
      x={labelX}
      y={labelY}
      textAnchor="middle"
      fontSize={12}
      fontWeight={600}
      fill="black"
      dominantBaseline="middle"
    >
      {formatted}
    </text>
  );
}
