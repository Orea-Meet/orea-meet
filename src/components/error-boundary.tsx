import React, { ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCw, Home, Copy, Check } from 'lucide-react';
import { copyText } from '../utils/url';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
  copied: boolean;
}

export class ErrorBoundary extends React.Component<Props, State> {
  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(props: Props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
      copied: false,
    };
  }

  public componentWillUnmount() {
    if (this.copyTimer) {
      clearTimeout(this.copyTimer);
      this.copyTimer = null;
    }
  }

  public static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[Orea Meet ErrorBoundary] Uncaught error:', error, errorInfo);
    this.setState({ errorInfo });
  }

  private handleReset = () => {
    this.setState({
      hasError: false,
      error: null,
      errorInfo: null,
      copied: false,
    });
  };

  private handleCopyError = async () => {
    const errorLog = `Orea Meet Error Log:\nTime: ${new Date().toISOString()}\nError: ${this.state.error?.message || 'Unknown'}\nStack: ${this.state.error?.stack || ''}\nComponent Stack: ${this.state.errorInfo?.componentStack || ''}`;
    const ok = await copyText(errorLog);
    if (ok) {
      this.setState({ copied: true });
      if (this.copyTimer) clearTimeout(this.copyTimer);
      this.copyTimer = setTimeout(() => this.setState({ copied: false }), 3000);
    }
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full bg-[#0b0b0d] text-white flex items-center justify-center p-4 font-sans selection:bg-white/20">
          <div className="w-full max-w-md apple-glass bg-[#141418]/95 border border-white/10 rounded-3xl p-6 sm:p-8 shadow-2xl flex flex-col items-center text-center gap-5">

            <div className="w-14 h-14 rounded-2xl bg-red-500/15 text-red-400 border border-red-500/20 flex items-center justify-center shrink-0 shadow-lg">
              <AlertTriangle className="w-7 h-7" />
            </div>

            <div className="space-y-1.5">
              <h1 className="text-xl font-bold tracking-tight text-white">Something went wrong</h1>
              <p className="text-xs text-white/60 leading-relaxed max-w-xs mx-auto">
                An unexpected error occurred in Orea Meet. You can reload the application or return home.
              </p>
            </div>

            {this.state.error && (
              <div className="w-full bg-black/40 border border-white/10 rounded-2xl p-3 text-left overflow-hidden">
                <div className="flex items-center justify-between pb-1.5 border-b border-white/5 text-[10px] font-mono text-white/40 uppercase">
                  <span>Error Details</span>
                  <button
                    onClick={this.handleCopyError}
                    className="flex items-center gap-1 text-white/60 hover:text-white transition-colors cursor-pointer"
                  >
                    {this.state.copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{this.state.copied ? 'Copied' : 'Copy log'}</span>
                  </button>
                </div>
                <div className="mt-2 text-xs font-mono text-red-300 break-words line-clamp-3">
                  {this.state.error.message}
                </div>
              </div>
            )}

            <div className="w-full flex flex-col gap-2.5 pt-2">
              <button
                onClick={this.handleReset}
                className="w-full py-3 px-4 rounded-2xl bg-white text-black font-semibold text-xs hover:bg-white/90 active:scale-98 transition-all flex items-center justify-center gap-2 cursor-pointer shadow-md"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Reload Component</span>
              </button>

              <a
                href="/"
                className="w-full py-3 px-4 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-white font-medium text-xs transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <Home className="w-4 h-4 text-white/70" />
                <span>Return to Home</span>
              </a>
            </div>

          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
