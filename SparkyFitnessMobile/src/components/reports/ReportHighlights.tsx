import React, { useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { READABLE_CONTENT_MAX_WIDTH } from '../ReadableWidthLayout';

export type ReportChangeTone = 'positive' | 'negative' | 'neutral';

export interface ReportHighlight {
  label: string;
  value: string;
  /** A short change against the previous period, e.g. "+4%". */
  change?: string;
  /** Colors the change: green when it is good news, red when not, grey when neither applies. */
  changeTone?: ReportChangeTone;
  testID?: string;
}

const CHANGE_CLASS: Record<ReportChangeTone, string> = {
  positive: 'text-text-success',
  negative: 'text-text-danger-subtle',
  neutral: 'text-text-secondary',
};

/**
 * The big-number tiles at the top of a report: the few figures worth seeing
 * before any chart, two to a row when space allows. Each can carry a change
 * against the previous period, colored by whether that direction is good.
 */
const ReportHighlights: React.FC<{ items: ReportHighlight[] }> = ({
  items,
}) => {
  const { width, fontScale } = useWindowDimensions();
  const [gridWidth, setGridWidth] = useState(0);
  // Before layout, account for the report gutters and the grid's negative margins.
  const availableWidth =
    gridWidth || Math.min(width, READABLE_CONTENT_MAX_WIDTH) - 24;
  // Each tile has 32 dp of horizontal padding around 100 dp of scalable text.
  const stacked = availableWidth < 2 * (32 + 100 * fontScale);

  return (
    <View
      className="flex-row flex-wrap -mx-1 mb-1"
      testID="report-highlights-grid"
      onLayout={({ nativeEvent }) => setGridWidth(nativeEvent.layout.width)}
    >
      {items.map((item) => (
        <View key={item.label} className={stacked ? 'w-full p-1' : 'w-1/2 p-1'}>
          <View
            testID={item.testID}
            className="bg-surface rounded-xl p-3 shadow-sm"
          >
            <Text className="text-text-secondary text-xs mb-1">
              {item.label}
            </Text>
            <Text className="text-text-primary text-xl font-bold">
              {item.value}
            </Text>
            {item.change ? (
              <Text
                className={`text-xs mt-0.5 font-medium ${
                  CHANGE_CLASS[item.changeTone ?? 'neutral']
                }`}
              >
                {item.change}
              </Text>
            ) : null}
          </View>
        </View>
      ))}
    </View>
  );
};

export default ReportHighlights;
