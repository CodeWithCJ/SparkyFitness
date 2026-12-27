import type React from 'react';

/** One figure in a workout card's stats strip. */
const StatCell: React.FC<{
  icon: React.ReactNode;
  value: string;
  label: string;
  /** Smaller line under the label, such as where a figure came from. */
  sublabel?: React.ReactNode;
  color: string;
}> = ({ icon, value, label, sublabel, color }) => (
  <div className="flex flex-col items-center justify-center py-2.5 px-1 gap-0.5">
    <span className={`${color} flex items-center gap-1`}>
      {icon}
      <span className="font-bold text-sm text-gray-800 dark:text-gray-100">
        {value}
      </span>
    </span>
    <span className="text-[10px] text-gray-400 dark:text-gray-500 uppercase tracking-wide font-medium">
      {label}
    </span>
    {sublabel && (
      <span className="text-[10px] text-gray-400 dark:text-gray-500 text-center leading-tight">
        {sublabel}
      </span>
    )}
  </div>
);

export default StatCell;
