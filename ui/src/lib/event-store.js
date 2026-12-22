/**
 * Event Store - Centralized storage for SSE event history
 *
 * Singleton that maintains a bounded history of SSE events and notifies subscribers.
 */

/** How many events are kept. The older ones are dropped and counted, so that the page can say so. */
export const MAX_EVENTS = 500;

export class EventStore {
  constructor() {
    this.events = [];
    this.maxEvents = MAX_EVENTS;
    this.received = 0; // all events added in this tab, also those no longer kept
    this.dropped = 0; // dropped for the limit, since the last clear
    this.subscribers = new Set();
    this.resets = 0;
    this.isInitialized = false;
    this.connected = false;
    this.lost = false; // the connection, since it was last there
  }

  initialize(sseClient) {
    if (this.isInitialized) return;

    // NOTE: do NOT add "keepalive" here. The server sends a `keepalive` envelope
    // every 30s on an idle connection so the client's heartbeat monitor can see it
    // (api/routers/events.py). It is deliberately unsubscribed: sse-client.js's
    // onmessage refreshes liveness before dispatching, so the heartbeat works
    // without it, and subscribing would flood the Activity page with
    // one entry every 30s forever.
    const types = [
      "cluster_state_changed",
      "instance_state_changed",
      "deployment_status_changed",
      // DR-0035: `pod_status_changed` is consciously dropped — v2 never
      // emitted it. `workflow_progress` is the in-workflow live signal.
      "workflow_progress",
      "snapshot_restore_completed",
      "job_started",
      "job_completed",
      "job_failed",
      "run_conflict",
      "server_shutdown",
      "reconciliation_skipped",
    ];
    for (const type of types) sseClient.on(type, (message) => this.addEvent(type, message));

    // "reconnected" is put in here, not taken from the client: the client says it only when it had to open a new
    // EventSource itself, and every lost connection is a gap in the list.
    sseClient.on("connected", () => {
      if (this.lost) this.addEvent("reconnected");
      this.connected = true;
      this.lost = false;
    });
    sseClient.on("disconnected", () => {
      if (this.connected) this.lost = true;
    });

    this.isInitialized = true;
  }

  addEvent(type, message) {
    this.received += 1;
    const event = {
      id: this.received,
      type,
      timestamp: message?.timestamp || new Date().toISOString(),
      data: message?.data || message || {},
    };

    // Newest first
    this.events = [event, ...this.events];
    this.trim();
    this.notifySubscribers();
  }

  trim() {
    if (this.events.length <= this.maxEvents) return;
    this.dropped += this.events.length - this.maxEvents;
    this.events = this.events.slice(0, this.maxEvents);
  }

  snapshot() {
    return { events: this.events, received: this.received, dropped: this.dropped };
  }

  subscribe(callback) {
    this.subscribers.add(callback);
    return () => {
      this.subscribers.delete(callback);
    };
  }

  notifySubscribers() {
    this.subscribers.forEach((callback) => {
      try {
        callback(this.events);
      } catch (err) {
        console.error("[EventStore] Error in subscriber:", err);
      }
    });
  }

  getEvents() {
    return this.events;
  }

  /** For another key: it must not see the events of the last one. */
  reset() {
    this.resets += 1;
    this.connected = false;
    this.lost = false;
    this.clearEvents();
  }

  clearEvents() {
    this.events = [];
    this.dropped = 0;
    this.notifySubscribers();
  }
}

export const eventStore = new EventStore();
