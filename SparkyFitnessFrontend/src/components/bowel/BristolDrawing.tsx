import {
  BRISTOL_ART,
  BRISTOL_ART_VIEWBOX,
  type BristolType,
} from '@workspace/shared';

export const BristolDrawing = ({
  type,
  className,
}: {
  type: number | null;
  className?: string;
}) => (
  <svg viewBox={BRISTOL_ART_VIEWBOX} className={className} aria-hidden>
    {type === null ? (
      <text x="60" y="62" textAnchor="middle" fontSize="48" fill="currentColor">
        ?
      </text>
    ) : (
      BRISTOL_ART[type as BristolType]?.map((path, index) => (
        <path
          key={index}
          {...path}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))
    )}
  </svg>
);
