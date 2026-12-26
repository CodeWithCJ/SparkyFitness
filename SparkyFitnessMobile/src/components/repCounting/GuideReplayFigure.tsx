import { useEffect, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { replayPose, type GuideReplay, type RepJoint } from '@workspace/shared';

import BodyFigure3D from './BodyFigure3D';

interface Props {
  replay: GuideReplay;
  joint: RepJoint;
  width: number;
  height: number;
  label: string;
}

/** The figure doing the saved rep, over and over. */
export default function GuideReplayFigure({ replay, ...figure }: Props) {
  const [elapsedMs, setElapsedMs] = useState(0);

  // The screen stays mounted under the camera; no drawing there.
  const focused = useIsFocused();

  useEffect(() => {
    if (!focused) return;
    const timer = setInterval(
      () => setElapsedMs((ms) => ms + replay.stepMs),
      replay.stepMs
    );
    return () => clearInterval(timer);
  }, [replay, focused]);

  return <BodyFigure3D pose={replayPose(replay, elapsedMs)} {...figure} />;
}
