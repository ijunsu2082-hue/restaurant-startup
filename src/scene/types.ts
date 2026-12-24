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
  /**
   * Play the opening once on mount: the room builds itself, the lamps come on, then the table states light up.
   * Ignored under prefers-reduced-motion.
   */
  intro?: boolean;
  /**
   * Scroll-driven story, read every frame. When set it overrides view, cctv, showDetections and showStatus.
   * 0: raw CAM 2 footage. 0 to 1: detection boxes draw on, table by table. 1 to 2: the camera lifts out of CAM 2,
   * the security-camera look falls away and it settles into the plan view with table states. Clamped to 0..2.
   */
  story?: { readonly current: number };
  /** Called once, when every shader is compiled and the first real frame is about to show. The intro starts here. */
  onReady?: () => void;
  className?: string;
}
