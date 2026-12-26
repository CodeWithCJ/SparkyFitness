import { useEffect, useState } from 'react';
import { replayPose, type GuideReplay, type RepJoint } from '@workspace/shared';

import BodyFigure from './BodyFigure';

interface Props {
  replay: GuideReplay;
  joint: RepJoint;
  label: string;
  unavailable: string;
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

  return <BodyFigure pose={replayPose(replay, elapsedMs)} {...figure} />;
}
