import type { ComponentType, ReactNode } from 'react';
import WidgetGrid from '@/components/widgets/WidgetGrid';
import {
  generateDefaultLayouts,
  isMealWidgetKey,
  type DashboardLayouts,
} from '@/utils/dashboardLayout';

export interface DiaryWidget {
  key: string;
  title: string;
  icon: ComponentType<{ className?: string }>;
  render: () => ReactNode;
  /** Drop the frame outside edit mode (meal cards form one timeline). */
  seamless?: boolean;
  /** With `seamless`, whether to draw the timeline rail (default true). */
  rail?: boolean;
}

interface DiaryWidgetGridProps {
  widgets: DiaryWidget[];
  toolbarContainer?: HTMLElement | null;
}

const PAGE_KEY = 'diary';

// Shown in the default and reset layout, but not added to a layout a person
// saved before the widget existed.
const HIDDEN_BY_DEFAULT = ['weight', 'journal'];

const diaryDefaultLayouts = (widgetKeys: string[]): DashboardLayouts =>
  generateDefaultLayouts(widgetKeys.filter(isMealWidgetKey));

const DiaryWidgetGrid = ({
  widgets,
  toolbarContainer,
}: DiaryWidgetGridProps) => (
  <WidgetGrid
    pageKey={PAGE_KEY}
    widgets={widgets}
    generateDefaultLayouts={diaryDefaultLayouts}
    hiddenByDefault={HIDDEN_BY_DEFAULT}
    toolbarContainer={toolbarContainer}
  />
);

export default DiaryWidgetGrid;
