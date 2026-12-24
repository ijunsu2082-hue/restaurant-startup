import { Component, Suspense, type ReactNode } from 'react';

/** Holds a 3D scene. If its code cannot be loaded or drawn, the picture is left out and the rest of the page carries on. */
export class SceneSlot extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? null : <Suspense fallback={null}>{this.props.children}</Suspense>;
  }
}
