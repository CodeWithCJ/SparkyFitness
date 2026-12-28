import { useCallback, useLayoutEffect, useRef, type ReactNode } from 'react';
import { View, type LayoutRectangle, type ViewProps } from 'react-native';
import { dashboardCardDefinition } from '../../constants/dashboardCards';
import {
  DASHBOARD_COLUMNS,
  DASHBOARD_ROW_HEIGHT,
  type DashboardCardInstance,
} from '../../utils/dashboardLayout';

export type DashboardGridBand = {
  start: number;
  end: number;
  // A wide band can contain two intrinsic cards at the same vertical offset.
  intrinsicRows?: readonly number[];
  layout: LayoutRectangle;
};

type BandLayoutCallback = (start: number, band?: DashboardGridBand) => void;

function GridBand({
  start,
  end,
  leftRow,
  rightRow,
  onBandLayout,
  ...props
}: ViewProps & {
  start: number;
  end: number;
  leftRow?: number;
  rightRow?: number;
  onBandLayout?: BandLayoutCallback;
}) {
  const lastLayout = useRef<LayoutRectangle>(null);
  const report = useCallback(
    (layout: LayoutRectangle) => {
      onBandLayout?.(start, {
        start,
        end,
        intrinsicRows:
          leftRow === undefined
            ? undefined
            : rightRow === undefined
              ? [leftRow]
              : [leftRow, rightRow],
        layout,
      });
    },
    [onBandLayout, start, end, leftRow, rightRow]
  );
  useLayoutEffect(() => {
    if (lastLayout.current) report(lastLayout.current);
    return () => onBandLayout?.(start);
  }, [onBandLayout, report, start]);
  return (
    <View
      {...props}
      testID={onBandLayout ? `dashboard-editor-band-${start}` : props.testID}
      onLayout={
        onBandLayout &&
        ((event) => {
          lastLayout.current = event.nativeEvent.layout;
          report(lastLayout.current);
        })
      }
    />
  );
}

export default function DashboardGrid({
  cards,
  wide,
  renderCard,
  empty,
  onBandLayout,
}: {
  cards: DashboardCardInstance[];
  wide: boolean;
  renderCard: (card: DashboardCardInstance) => ReactNode;
  empty?: ReactNode;
  onBandLayout?: BandLayoutCallback;
}) {
  const sorted = [...cards].sort(
    (a, b) => a.row - b.row || a.column - b.column
  );
  const blocks: ReactNode[] = [];
  let cursor = 0;
  let content = false;
  let index = 0;
  while (index < sorted.length) {
    const card = sorted[index];
    if (card.row > cursor) {
      blocks.push(
        <GridBand
          key={card.id + '-gap'}
          start={cursor}
          end={card.row}
          onBandLayout={onBandLayout}
          style={{ height: (card.row - cursor) * DASHBOARD_ROW_HEIGHT }}
        />
      );
    }
    if (dashboardCardDefinition(card.cardKey).heightMode === 'intrinsic') {
      const row: { card: DashboardCardInstance; node: ReactNode }[] = [];
      let nextRow = card.row;
      while (index < sorted.length) {
        const item = sorted[index];
        if (
          item.row !== nextRow ||
          dashboardCardDefinition(item.cardKey).heightMode !== 'intrinsic'
        )
          break;
        const node = renderCard(item);
        if (node != null) {
          content = true;
          row.push({ card: item, node });
        }
        nextRow++;
        index++;
      }
      const columns = wide ? 2 : 1;
      for (let offset = 0; offset < row.length; offset += columns) {
        const items = row.slice(offset, offset + columns);
        blocks.push(
          <GridBand
            key={items[0].card.id}
            start={items[0].card.row}
            end={items[items.length - 1].card.row + 1}
            leftRow={items[0].card.row}
            rightRow={items[1]?.card.row}
            onBandLayout={onBandLayout}
            className="flex-row justify-between items-start"
          >
            {items.map(({ card: item, node }) => (
              <View key={item.id} style={{ width: wide ? '49%' : '100%' }}>
                {node}
              </View>
            ))}
          </GridBand>
        );
      }
      cursor = nextRow;
      continue;
    }
    const start = card.row;
    let end = start + card.rowSpan;
    const items: ReactNode[] = [];
    while (index < sorted.length) {
      const item = sorted[index];
      if (
        item.row >= end ||
        dashboardCardDefinition(item.cardKey).heightMode !== 'grid'
      )
        break;
      end = Math.max(end, item.row + item.rowSpan);
      const node = renderCard(item);
      if (node != null) content = true;
      items.push(
        <View
          key={item.id}
          style={{
            position: 'absolute',
            left: `${(100 * item.column) / DASHBOARD_COLUMNS}%`,
            width: `${(100 * item.columnSpan) / DASHBOARD_COLUMNS}%`,
            top: (item.row - start) * DASHBOARD_ROW_HEIGHT,
            height: item.rowSpan * DASHBOARD_ROW_HEIGHT,
            paddingRight: 8,
            paddingBottom: 8,
          }}
        >
          {node}
        </View>
      );
      index++;
    }
    blocks.push(
      <GridBand
        key={card.id}
        start={start}
        end={end}
        onBandLayout={onBandLayout}
        style={{ height: (end - start) * DASHBOARD_ROW_HEIGHT }}
      >
        {items}
      </GridBand>
    );
    cursor = end;
  }
  return <>{content ? blocks : empty}</>;
}
