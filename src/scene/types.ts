import type { Sim } from '../sim/types';

/** overview: orbitable 3D cutaway. plan: straight down. CAM n: through that security camera. */
export type SceneView = 'overview' | 'plan' | 'CAM 1' | 'CAM 2' | 'CAM 3';

export interface FloorSceneProps {
  sim: Sim;
  view: SceneView;
  /** Coloured state rings and floating labels with the timer on each table. */
  showStatus?: boolean;
  /** Detector boxes around people and tables, drawn over the picture. */
  showDetections?: boolean;
  /** Draw each security camera and its field of view in the overview. */
  showCameras?: boolean;
  selectedTableId?: string | null;
  onSelectTable?: (id: string | null) => void;
  /** false: no orbiting, slow drift instead. For the landing page hero. */
  interactive?: boolean;
  /** Security-camera picture treatment: desaturated, grain, timestamp, camera label. */
  cctv?: boolean;
  /** Cheaper shadows and lower pixel ratio for small or secondary views. */
  quality?: 'high' | 'low';
  className?: string;
}
