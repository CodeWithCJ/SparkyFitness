import React from 'react';
import Svg, { Path } from 'react-native-svg';
import {
  BRISTOL_ART,
  BRISTOL_ART_ASPECT,
  BRISTOL_ART_VIEWBOX,
  type BristolType,
} from '@workspace/shared';

interface Props {
  type: BristolType;
  /** In points; left out, it fills the width it is given. */
  width?: number;
}

export const BristolDrawing: React.FC<Props> = ({ type, width }) => (
  <Svg
    width={width ?? '100%'}
    height={width === undefined ? undefined : width / BRISTOL_ART_ASPECT}
    style={
      width === undefined ? { aspectRatio: BRISTOL_ART_ASPECT } : undefined
    }
    viewBox={BRISTOL_ART_VIEWBOX}
  >
    {BRISTOL_ART[type].map((path, index) => (
      <Path
        key={index}
        {...path}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    ))}
  </Svg>
);
