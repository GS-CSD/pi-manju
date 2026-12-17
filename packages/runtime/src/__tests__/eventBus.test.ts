import { describe, expect, it } from "vitest";
import type { JarvisEvent } from "@jarvis/shared";
import { createEventBus } from "../eventBus";

function makeEvent(id: string): JarvisEvent {
  return {
    id,
    type: "voice.state_changed",
    timestamp: "2026-05-08T00:00:00.000Z",
    source: "runtime",
    payload: {
      state: "listening"
    }
  };
}

describe("createEventBus", () => {
  it("publishes events to subscribers", () => {
    const bus = createEventBus();
    const received: JarvisEvent[] = [];

    const unsubscribe = bus.subscribe(event => received.push(event));
    bus.publish(makeEvent("evt_1"));
    unsubscribe();

    expect(received.map(event => event.id)).toEqual(["evt_1"]);
  });

  it("does not publish to unsubscribed listeners", () => {
    const bus = createEventBus();
    const received: JarvisEvent[] = [];

    const unsubscribe = bus.subscribe(event => received.push(event));
    unsubscribe();
    bus.publish(makeEvent("evt_2"));

    expect(received).toEqual([]);
  });

  it("replays event history in order", () => {
    const bus = createEventBus({ historyLimit: 2 });
    bus.publish(makeEvent("evt_1"));
    bus.publish(makeEvent("evt_2"));
    bus.publish(makeEvent("evt_3"));

    expect(bus.history().map(event => event.id)).toEqual(["evt_2", "evt_3"]);
  });
});
