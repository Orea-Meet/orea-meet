export type WSMessage = {
  type: string;
  data: any;
};

export class MeetingWSClient {
  private socket: WebSocket | null = null;
  private meetingId: string;
  private listeners: Map<string, Set<(data: any) => void>> = new Map();
  private reconnectTimer: any = null;
  private pingInterval: any = null;
  private isDestroyed = false;
  private isAuthenticated = false;

  constructor(meetingId: string) {
    this.meetingId = meetingId;
    this.connect();
  }

  private connect() {
    if (this.isDestroyed) return;
    this.isAuthenticated = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host;

    // Keep auth token and room identifier out of the WebSocket URL query string
    let token = '';
    try {
      token = localStorage.getItem('orea_auth_token') || '';
    } catch {}

    const url = `${protocol}//${host}/ws`;

    try {
      this.socket = new WebSocket(url);

      this.socket.onopen = () => {
        if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
        // Send credentials in-band as the initial WebSocket frame
        this.socket.send(JSON.stringify({
          type: 'auth',
          token,
          meetingId: this.meetingId
        }));
      };

      this.socket.onmessage = (event) => {
        try {
          const message: WSMessage = JSON.parse(event.data);
          if (message.type === 'pong') return;

          if (message.type === 'auth_ok') {
            this.isAuthenticated = true;
            if (this.pingInterval) clearInterval(this.pingInterval);
            this.pingInterval = setInterval(() => {
              if (this.socket && this.socket.readyState === WebSocket.OPEN) {
                this.socket.send(JSON.stringify({ type: 'ping' }));
              }
            }, 15000);

            const onOpenHandlers = this.listeners.get('open');
            if (onOpenHandlers) {
              onOpenHandlers.forEach(fn => fn(true));
            }
            return;
          }

          const handlers = this.listeners.get(message.type);
          if (handlers) {
            handlers.forEach(fn => fn(message.data));
          }
          const wildcardHandlers = this.listeners.get('*');
          if (wildcardHandlers) {
            wildcardHandlers.forEach(fn => fn(message));
          }
        } catch (e) {
          console.warn('[WS] Parse message error:', e);
        }
      };

      this.socket.onclose = (event: CloseEvent) => {
        this.isAuthenticated = false;
        if (this.pingInterval) clearInterval(this.pingInterval);
        if (!this.isDestroyed) {
          // Do not loop reconnect on terminal authentication or closed meeting states
          if (event.code === 4001 || event.code === 4003 || event.code === 4004) {
            return;
          }
          this.reconnectTimer = setTimeout(() => this.connect(), 2000);
        }
      };

      this.socket.onerror = () => {
        // Socket errors trigger close event automatically; keep log quiet
      };
    } catch (err) {
      if (!this.isDestroyed) {
        this.reconnectTimer = setTimeout(() => this.connect(), 3000);
      }
    }
  }

  public send(type: string, data: any): boolean {
    if (this.socket && this.socket.readyState === WebSocket.OPEN && this.isAuthenticated) {
      this.socket.send(JSON.stringify({ type, ...data }));
      return true;
    }
    return false;
  }

  public sendSignal(to: string, from: string, signal: any): boolean {
    return this.send('signal', { to, from, signal });
  }

  public sendBroadcast(action: string, payload: any = {}): boolean {
    return this.send('broadcast', { action, payload });
  }

  public on(type: string, callback: (data: any) => void) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type)!.add(callback);
    return () => this.off(type, callback);
  }

  public off(type: string, callback: (data: any) => void) {
    const handlers = this.listeners.get(type);
    if (handlers) {
      handlers.delete(callback);
    }
  }

  public isConnected(): boolean {
    return this.socket !== null && this.socket.readyState === WebSocket.OPEN && this.isAuthenticated;
  }

  public destroy() {
    this.isDestroyed = true;
    this.isAuthenticated = false;
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      this.socket.onopen = null;
      this.socket.onmessage = null;
      this.socket.onclose = null;
      this.socket.onerror = null;
      try {
        if (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING) {
          this.socket.close();
        }
      } catch {}
      this.socket = null;
    }
    this.listeners.clear();
  }
}
