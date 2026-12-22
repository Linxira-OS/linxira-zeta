import type { ClientBootstrap, ClientCommandAccepted, ClientCommandRequest, ClientEvent, ClientQueryRequest, ClientQueryResponse, ClientTransport, CommandName, QueryName, SubscriptionScope, Unsubscribe } from '@linxiraos/pages-contract';
import type { ClientContextScope } from '@linxiraos/pages-contract';
import { isNetworkFetchFailure } from './fetchError';
import { HOST_RESYNC_REASONS } from './hostEvents';

async function delay(ms: number): Promise<void> {
  if (ms <= 0) return;
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

export interface WebSocketLike { send(data: string): void; close(): void; onopen?: () => void; onmessage?: (event: { data: string }) => void; onclose?: () => void; }

/**
 * The fetch shape this transport needs. `typeof fetch` includes `preconnect`
 * and other runtime extras, which a wrapper cannot honestly provide.
 */
export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface BrowserWebClientOptions { baseUrl: string; contextId?: string; supportsContexts?: boolean; fetcher?: FetchLike; webSocketFactory?: (url: string) => WebSocketLike; /** Reconnect base delay; a test seam, production omits it (500 ms). */ reconnectBaseMs?: number; /** One-shot retry delay for network-rejected reads; production omits it (200 ms). */ retryDelayMs?: number; }

/**
 * A non-2xx answer from the Pages host.
 *
 * The status alone is not enough to act on: `403` may mean a CSRF refusal, a
 * scope refusal, or a `totp_required` challenge that the caller should answer.
 * `code` carries the host's own error word so a transport consumer can branch
 * without re-parsing a response that was already consumed.
 */
export class PagesHttpError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(status: number, code: string | undefined) {
    super(`http_${status}`);
    this.name = 'PagesHttpError';
    this.status = status;
    this.code = code;
  }
}

/** Read the host's `{error}` word without failing on an empty/non-JSON body. */
async function errorCode(response: Response): Promise<string | undefined> {
  try {
    const body: unknown = await response.clone().json();
    if (body !== null && typeof body === 'object' && 'error' in body && typeof body.error === 'string') return body.error;
  } catch {
    // Non-JSON body: the status is the only signal.
  }
  return undefined;
}

/** Browser-side ClientTransport over the HTTP/WebSocket adapter. */
export class BrowserWebClientTransport implements ClientTransport {
  get supportsContexts(): boolean { return this.#options.supportsContexts ?? true; }
  readonly #options: BrowserWebClientOptions;
  #closing: Promise<void> | undefined;
  #bootstrapped = false;
  #bootstrapPromise: Promise<ClientBootstrap> | undefined;
  readonly #pendingSubscriptions = new Set<() => Promise<void> | undefined>();
  readonly #openingSubscriptions = new Set<Promise<void>>();
  readonly #base: string; readonly #fetch: FetchLike; readonly #wsFactory?: (url: string) => WebSocketLike; #csrf?: string; #closed=false; readonly #sockets = new Set<WebSocketLike>();
  constructor(options: BrowserWebClientOptions) { this.#options = options; this.#base = options.baseUrl.replace(/\/$/, ''); this.#fetch = options.fetcher ?? globalThis.fetch.bind(globalThis); if (options.webSocketFactory) this.#wsFactory = options.webSocketFactory; }
  async pair(code: string): Promise<void> {
    const r = await this.#fetch(this.#base+'/api/v1/pair',{method:'POST',credentials:'include',headers:{'content-type':'application/json','Origin': this.#base},body:JSON.stringify({code})});
    if(!r.ok) throw new PagesHttpError(r.status, await errorCode(r));
    const b=await r.json() as {csrf?:string};
    if(typeof b.csrf!=='string') throw new PagesHttpError(500, 'pair_failed');
    this.#csrf=b.csrf;
  }
  async openContext(scope: ClientContextScope): Promise<ClientTransport> {
    if (!this.supportsContexts) throw new Error('context_unavailable');
    if (!this.#bootstrapped) await this.bootstrap();
    const result = await this.req('/api/v1/context/open', 'POST', scope) as { contextId: string };
    const client = new BrowserWebClientTransport({ ...this.#options, contextId: result.contextId });
    if (this.#csrf !== undefined) client.#csrf = this.#csrf;
    if (this.#closed) { await client.close(); throw new Error('transport_closed'); }
    return client;
  }
  async bootstrap(): Promise<ClientBootstrap> {
    if (this.#closed) throw new Error('transport_closed');
    if (this.#bootstrapPromise) return this.#bootstrapPromise;
    const pending = this.fetchBootstrap();
    this.#bootstrapPromise = pending;
    try { return await pending; }
    finally { if (this.#bootstrapPromise === pending) this.#bootstrapPromise = undefined; }
  }
  private async fetchBootstrap(): Promise<ClientBootstrap> {
    const headers: Record<string, string> = {};
    if (this.#options.contextId) headers['X-Pages-Context'] = this.#options.contextId;
    const get = () => this.#fetch(this.#base+'/api/v1/bootstrap',{method:'GET',credentials:'include',headers});
    let r: Response;
    try {
      r = await get();
    } catch (error) {
      // A dev page can load before its Vite proxy target answers. Reads are
      // safe to repeat once on a browser network rejection; HTTP errors and
      // auth failures are not retried here.
      if (this.#closed || !isNetworkFetchFailure(error)) throw error;
      await delay(this.#options.retryDelayMs ?? 200);
      if (this.#closed) throw new Error('transport_closed');
      r = await get();
    }
    if(!r.ok) throw new PagesHttpError(r.status, await errorCode(r));
    const csrf = r.headers.get('x-pages-csrf');
    if(csrf) this.#csrf = csrf;
    const bootstrap = await r.json() as ClientBootstrap;
    if (this.#closed) throw new Error('transport_closed');
    this.#bootstrapped = true;
    for (const open of this.#pendingSubscriptions) open();
    this.#pendingSubscriptions.clear();
    await Promise.all(this.#openingSubscriptions);
    if (this.#closed) throw new Error('transport_closed');
    return bootstrap;
  }
  async query<T extends QueryName>(request: ClientQueryRequest<T>): Promise<ClientQueryResponse<T>> { return this.req('/api/v1/query','POST',request) as Promise<ClientQueryResponse<T>>; }
  async command<T extends CommandName>(request: ClientCommandRequest<T>): Promise<ClientCommandAccepted<T>> { return this.req('/api/v1/command','POST',request) as Promise<ClientCommandAccepted<T>>; }
  subscribe(scope: SubscriptionScope, listener: (event: ClientEvent)=>void): Unsubscribe {
    if(this.#closed) throw new Error('transport_closed');
    if(!this.#wsFactory) throw new Error('websocket_unavailable');
    let active = true;
    let socket: WebSocketLike | undefined;
    let retry: number | undefined;
    let attempts = 0;
    let opened = false;
    let everOpened = false;
    let lastEnvelope: { readonly authorityEpoch: number; readonly stateVersion: number; readonly cursor: string; readonly occurredAt: string } | undefined;

    /** The Host does not replay events across a socket gap; one resync is enough. */
    const emitReconnectResync = () => {
      if (!active || this.#closed) return;
      const base = lastEnvelope;
      const event: ClientEvent = {
        kind: 'resync.required',
        reason: HOST_RESYNC_REASONS.reconnect,
        authorityEpoch: base?.authorityEpoch ?? 0,
        stateVersion: base?.stateVersion ?? 0,
        cursor: base?.cursor ?? '',
        occurredAt: new Date().toISOString(),
      };
      try { listener(event); } catch {}
    };

    /**
     * The host closes an event socket on device revoke, session expiry or a
     * transient restart. Reopen it with bounded backoff so later command
     * receipts can still arrive; an in-flight receipt lost in the gap cannot
     * be replayed and still settles through `waitReceipt`'s timeout.
     */
    const scheduleRetry = () => {
      if (!active || this.#closed || retry !== undefined) return;
      const base = this.#options.reconnectBaseMs ?? 500;
      const delay = Math.min(15_000, base * 2 ** Math.min(attempts, 5));
      attempts += 1;
      retry = setTimeout(() => {
        retry = undefined;
        if (active && !this.#closed) void connect(false).catch(() => {});
      }, delay) as unknown as number;
    };

    const connect = (trackOpening: boolean): Promise<void> => {
      if (!active || this.#closed) return Promise.resolve();
      const ws = this.#wsFactory!(this.#base.replace(/^http/,'ws')+'/api/v1/events'+(this.#options.contextId ? '?contextId='+encodeURIComponent(this.#options.contextId) : ''));
      socket = ws;
      this.#sockets.add(ws);
      const { promise: opening, resolve, reject } = Promise.withResolvers<void>();
      let settled = false;
      ws.onopen=()=>{
        attempts = 0;
        opened = true;
        ws.send(JSON.stringify({scope}));
        if (!settled) { settled = true; resolve(); }
        const reconnecting = everOpened;
        everOpened = true;
        if (reconnecting) emitReconnectResync();
      };
      ws.onmessage=(e)=>{
        try {
          const event = JSON.parse(e.data) as ClientEvent;
          if (event !== null && typeof event === 'object' && typeof event.kind === 'string') {
            lastEnvelope = {
              authorityEpoch: typeof event.authorityEpoch === 'number' ? event.authorityEpoch : 0,
              stateVersion: typeof event.stateVersion === 'number' ? event.stateVersion : 0,
              cursor: typeof event.cursor === 'string' ? event.cursor : '',
              occurredAt: typeof event.occurredAt === 'string' ? event.occurredAt : new Date().toISOString(),
            };
          }
          listener(event);
        } catch {}
      };
      ws.onclose=()=>{
        this.#sockets.delete(ws);
        if (!settled) { settled = true; reject(new Error('websocket_closed')); }
        if (!active || this.#closed) return;
        // The first open is awaited by bootstrap; a failed one is reported
        // there instead of spinning. Any later drop keeps retrying.
        if (opened || this.#bootstrapped) { opened = false; scheduleRetry(); }
      };
      if (trackOpening) {
        this.#openingSubscriptions.add(opening);
        void opening.then(() => this.#openingSubscriptions.delete(opening), () => this.#openingSubscriptions.delete(opening));
      }
      return opening;
    };
    const open = () => connect(true);
    if (this.#bootstrapped) void open()?.catch(() => {}); else this.#pendingSubscriptions.add(open);
    return ()=>{
      active = false;
      if (retry !== undefined) { clearTimeout(retry); retry = undefined; }
      this.#pendingSubscriptions.delete(open);
      if (socket) { this.#sockets.delete(socket); socket.close(); }
    };
  }
  close(): Promise<void> {
    if (this.#closing) return this.#closing;
    this.#closing = this.#options.contextId ? this.req('/api/v1/context/close', 'POST', {}).then(() => {}) : Promise.resolve();
    this.#closed = true;
    for (const ws of this.#sockets) ws.close();
    this.#sockets.clear();
    this.#pendingSubscriptions.clear();
    return this.#closing;
  }
  private async req(path:string, method:string, body?:unknown): Promise<unknown> {
    if(this.#closed) throw new Error('transport_closed');
    const headers: Record<string,string> = {};
    if (this.#options.contextId) headers['X-Pages-Context'] = this.#options.contextId;
    const init: RequestInit = {method,credentials:'include',headers};
    if(body!==undefined){ headers['content-type']='application/json'; headers['X-Pages-CSRF']=this.#csrf ?? ''; init.body=JSON.stringify(body); }
    const r=await this.#fetch(this.#base+path,init);
    if(!r.ok) throw new PagesHttpError(r.status, await errorCode(r));
    return r.json();
  }
}
