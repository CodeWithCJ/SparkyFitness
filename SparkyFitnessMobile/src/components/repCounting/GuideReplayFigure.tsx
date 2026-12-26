import { useEffect, useState } from 'react';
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

  useEffect(() => {
    const timer = setInterval(
      () => setElapsedMs((ms) => ms + replay.stepMs),
      replay.stepMs
    );
    return () => clearInterval(timer);
  }, [replay]);

  return <BodyFigure3D pose={replayPose(replay, elapsedMs)} {...figure} />;
}
