import { Component, type ErrorInfo, type ReactNode } from "react";

type BootBoundaryProps = {
  children: ReactNode;
};

type BootBoundaryState = {
  error: Error | null;
};

export class BootBoundary extends Component<BootBoundaryProps, BootBoundaryState> {
  state: BootBoundaryState = {
    error: null
  };

  static getDerivedStateFromError(error: Error): BootBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error("pi-漫剧 renderer failed to start", error, errorInfo);
  }

  render(): ReactNode {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <main className="boot-fallback" role="alert" aria-label="pi-漫剧 startup failure">
        <p>pi-漫剧</p>
        <h1>前端启动失败</h1>
        <span>{this.state.error.message || String(this.state.error)}</span>
        <small>请刷新页面；如果仍然黑屏，把这段错误发给 Codex，我会继续定位。</small>
      </main>
    );
  }
}
