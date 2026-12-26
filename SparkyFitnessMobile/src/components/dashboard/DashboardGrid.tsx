import React from 'react';
import { View } from 'react-native';
import { dashboardCardDefinition } from '../../constants/dashboardCards';
import {
  DASHBOARD_COLUMNS,
  DASHBOARD_ROW_HEIGHT,
  type DashboardCardInstance,
} from '../../utils/dashboardLayout';

export default function DashboardGrid({
  cards,
  wide,
  renderCard,
  empty,
}: {
  cards: DashboardCardInstance[];
  wide: boolean;
  renderCard: (card: DashboardCardInstance) => React.ReactNode;
  empty?: React.ReactNode;
}) {
  const sorted = [...cards].sort(
    (a, b) => a.row - b.row || a.column - b.column
  );
  const blocks: React.ReactNode[] = [];
  let cursor = 0;
  let content = false;
  let index = 0;
  while (index < sorted.length) {
    const card = sorted[index];
    if (card.row > cursor) {
      blocks.push(
        <View
          key={card.id + '-gap'}
          style={{ height: (card.row - cursor) * DASHBOARD_ROW_HEIGHT }}
        />
      );
    }
    if (dashboardCardDefinition(card.cardKey).heightMode === 'intrinsic') {
      const row: React.ReactNode[] = [];
      let rowId = card.id;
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
          if (!row.length) rowId = item.id;
          row.push(
            <View key={item.id} style={{ width: wide ? '49%' : '100%' }}>
              {node}
            </View>
          );
        }
        nextRow++;
        index++;
      }
      blocks.push(
        <View
          key={rowId}
          className="flex-row flex-wrap justify-between items-start"
        >
          {row}
        </View>
      );
      cursor = nextRow;
      continue;
    }
    const start = card.row;
    let end = start + card.rowSpan;
    const items: React.ReactNode[] = [];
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
      <View
        key={card.id}
        style={{ height: (end - start) * DASHBOARD_ROW_HEIGHT }}
      >
        {items}
      </View>
    );
    cursor = end;
  }
  return <>{content ? blocks : empty}</>;
}
