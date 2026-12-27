import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import {
  DashPathEffect,
  Line,
  Text as SkiaText,
  vec,
  type SkFont,
} from '@shopify/react-native-skia';
import { layoutMarkLabels, type MedicationDoseMark } from '@workspace/shared';
import { formatTooltipDate } from '../charts/chartFormatting';
import { markLabel } from '../../utils/customReportMarks';

export interface PlacedMark {
  /** Days after the chart's first bucket, its x value. */
  x: number;
  mark: MedicationDoseMark;
}

interface CustomReportMarkLinesProps {
  marks: readonly PlacedMark[];
  xScale: (x: number) => number;
  bounds: { left: number; right: number; top: number; bottom: number };
  font: SkFont;
  color: string;
  /** Name each medication on its line, where no list below the chart does. */
  withNames?: boolean;
}

const DASH = [8, 4];

/**
 * Dashed lines on the days a medication started, changed dose or stopped, with the words
 * above each where there is room; the list below the chart has them all.
 */
export const CustomReportMarkLines: React.FC<CustomReportMarkLinesProps> = ({
  marks,
  xScale,
  bounds,
  font,
  color,
  withNames = false,
}) => {
  const { t } = useTranslation();
  const laidOut = useMemo(
    () =>
      layoutMarkLabels(
        marks.map(({ x, mark }) => ({
          date: mark.date,
          x: xScale(x),
          label: markLabel(mark, withNames, t),
        })),
        { x: bounds.left, width: bounds.right - bounds.left },
        (label) => font.measureText(label).width
      ),
    [marks, xScale, bounds, font, t, withNames]
  );
  return (
    <>
      {laidOut.map(({ date, x, label, labelX, showLabel }) => (
        <React.Fragment key={date}>
          <Line
            p1={vec(x, bounds.top)}
            p2={vec(x, bounds.bottom)}
            color={color}
            strokeWidth={1.5}
          >
            <DashPathEffect intervals={DASH} />
          </Line>
          {showLabel && (
            <SkiaText
              x={labelX}
              y={bounds.top + font.getSize()}
              text={label}
              font={font}
              color={color}
            />
          )}
        </React.Fragment>
      ))}
    </>
  );
};

/** Every mark in the window in words, with the medication's name. */
export const CustomReportMarkList: React.FC<{
  marks: readonly MedicationDoseMark[];
}> = ({ marks }) => {
  const { t } = useTranslation();
  if (marks.length === 0) return null;
  return (
    <View className="mt-3" testID="custom-report-medication-marks">
      <Text className="text-text-secondary text-xs font-semibold mb-1">
        {t('customReports.marks.title', { defaultValue: 'Medication changes' })}
      </Text>
      {marks.map((mark) => (
        <Text key={mark.date} className="text-text-secondary text-xs">
          {`${formatTooltipDate(mark.date)}  ${markLabel(mark, true, t)}`}
        </Text>
      ))}
    </View>
  );
};
