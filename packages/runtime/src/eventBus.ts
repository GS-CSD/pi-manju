import type { JarvisEvent } from "@jarvis/shared";

export type EventListener = (event: JarvisEvent) => void;

export type EventBus = {
  publish(event: JarvisEvent): void;
  subscribe(listener: EventListener): () => void;
  history(): JarvisEvent[];
};

export type EventBusOptions = {
  historyLimit?: number;
};

export function createEventBus(options: EventBusOptions = {}): EventBus {
  const historyLimit = options.historyLimit ?? 100;
  const listeners = new Set<EventListener>();
  const events: JarvisEvent[] = [];

  return {
    publish(event) {
      events.push(event);
      if (events.length > historyLimit) {
        events.splice(0, events.length - historyLimit);
      }

      for (const listener of listeners) {
        listener(event);
      }
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    history() {
      return [...events];
    }
  };
}
