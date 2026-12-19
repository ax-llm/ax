import { getEventListeners } from 'node:events';

import { describe, expect, it, vi } from 'vitest';

import { AxInMemoryEventStore } from './memoryStore.js';
import { type AxEventIngress, AxManualEventClock } from './types.js';

function ingress(id: string, type: string): AxEventIngress {
  return {
    event: {
      specversion: '1.0',
      id,
      source: 'app://tests',
      type,
      data: { value: id },
    },
  };
}

function descriptor(instanceKey: string) {
  return {
    routeId: 'route',
    action: 'observe' as const,
    instanceKey,
    sizeBytes: 10,
  };
}

describe('AxInMemoryEventStore.enqueue', () => {
  it('keeps latest-only replacement and strict ordering within one identity scope', async () => {
    const store = new AxInMemoryEventStore({ maxPendingDeliveries: 2 });
    const publish = (tenantId: string, id: string, availableAt: number) =>
      store.enqueue({
        ingress: { ...ingress(id, 'work'), identity: { tenantId } },
        deliveries: [
          { ...descriptor('shared'), availableAt, coalesce: 'latest' },
        ],
        acceptedAt: 0,
        publishTimeoutMs: 0,
      });

    const first = await publish('a', 'first', 200);
    const other = await publish('b', 'second', 100);
    expect(other.deliveryIds).not.toEqual(first.deliveryIds);
    await expect(publish('c', 'full', 100)).rejects.toThrow();
    const replacement = await publish('a', 'replacement', 200);
    expect(replacement.deliveryIds).toEqual(first.deliveryIds);
    expect((await store.claim('one', 100))?.ingress.event.id).toBe('second');
    expect((await store.claim('two', 200))?.ingress.event.id).toBe(
      'replacement'
    );
    await store.close();
  });

  it('never replaces a queued retry or an event that is already due', async () => {
    const store = new AxInMemoryEventStore();
    const publish = (id: string, acceptedAt: number) =>
      store.enqueue({
        ingress: ingress(id, 'work'),
        deliveries: [
          {
            ...descriptor('shared'),
            availableAt: acceptedAt + 100,
            coalesce: 'latest',
          },
        ],
        acceptedAt,
        publishTimeoutMs: 0,
      });
    const first = await publish('first', 0);
    const second = await publish('second', 100);
    expect(second.deliveryIds).not.toEqual(first.deliveryIds);
    const claimed = await store.claim('worker', 100);
    await store.saveDelivery({
      ...claimed!,
      status: 'queued',
      attempt: 1,
      availableAt: 300,
    });
    const third = await publish('third', 150);
    expect(third.deliveryIds).toEqual(second.deliveryIds);
    expect(await store.nextAvailableAt(150)).toBe(300);
    const retry = await store.claim('worker', 300);
    expect(retry?.ingress.event.id).toBe('first');
    expect(await store.nextAvailableAt(300)).toBeUndefined();
    const waiting = store.waitForWork();
    await store.saveDelivery({ ...retry!, status: 'succeeded' });
    await waiting;
    expect((await store.claim('worker', 300))?.ingress.event.id).toBe('third');
    await store.close();
  });

  it.each([
    {
      maxPendingDeliveries: 1,
      maxPendingBytes: 100,
      seedCount: 1,
      deliveryCount: 1,
    },
    {
      maxPendingDeliveries: 2,
      maxPendingBytes: 100,
      seedCount: 2,
      deliveryCount: 1,
    },
    {
      maxPendingDeliveries: 2,
      maxPendingBytes: 10,
      seedCount: 1,
      deliveryCount: 1,
    },
    {
      maxPendingDeliveries: 4,
      maxPendingBytes: 100,
      seedCount: 4,
      deliveryCount: 2,
    },
  ])(
    'deduplicates concurrent publishers after capacity becomes available: %j',
    async ({ seedCount, deliveryCount, ...limits }) => {
      const clock = new AxManualEventClock(1_000);
      const store = new AxInMemoryEventStore({ clock, ...limits });
      const request = {
        ingress: ingress('repeated', 'work'),
        deliveries: Array.from({ length: deliveryCount }, (_, index) =>
          descriptor(`repeated-${index}`)
        ),
        acceptedAt: clock.now(),
        publishTimeoutMs: 1_000,
      };
      const seed = await store.enqueue({
        ...request,
        ingress: ingress('seed', 'work'),
        deliveries: Array.from({ length: seedCount }, (_, index) =>
          descriptor(`seed-${index}`)
        ),
      });

      // Both publishers pass the initial dedupe check while the inbox is full.
      const first = store.enqueue(request);
      const repeated = store.enqueue(request).then(
        (receipt) => ({ receipt }),
        (error: unknown) => ({ error })
      );
      const seeds = await Promise.all(
        seed.deliveryIds.map((id) => store.getDelivery(id))
      );
      await Promise.all(
        seeds.map((delivery) =>
          store.saveDelivery({ ...delivery!, status: 'succeeded' })
        )
      );

      const accepted = await first;
      // A duplicate needs no extra capacity, even if the first delivery fills
      // the inbox again. Advancing the clock exposes an incorrect second wait.
      clock.advanceBy(request.publishTimeoutMs);
      expect(accepted.duplicate).toBe(false);
      expect(await repeated).toEqual({
        receipt: { ...accepted, duplicate: true },
      });

      for (const id of accepted.deliveryIds) {
        const claimed = await store.claim('worker', clock.now());
        expect(claimed?.id).toBe(id);
        await store.saveDelivery({ ...claimed!, status: 'succeeded' });
      }
      expect(await store.claim('other-worker', clock.now())).toBeUndefined();
      expect(await store.isIdle()).toBe(true);
      await store.close();
    }
  );

  it.each([
    { identity: { tenantId: 'other' } },
    { identity: { accountId: 'other' } },
    { identity: { userId: 'other' } },
    { identity: { sessionId: 'other' } },
    { event: { ...ingress('same', 'work').event, source: 'app://other' } },
    { event: { ...ingress('other', 'work').event } },
  ])('preserves distinct dedupe scopes after waiting: %j', async (scope) => {
    const clock = new AxManualEventClock(1_000);
    const store = new AxInMemoryEventStore({ clock, maxPendingDeliveries: 2 });
    const request = {
      ingress: ingress('same', 'work'),
      deliveries: [descriptor('same')],
      acceptedAt: clock.now(),
      publishTimeoutMs: 1_000,
    };
    const seed = await store.enqueue({
      ...request,
      ingress: ingress('seed', 'work'),
      deliveries: [descriptor('seed-1'), descriptor('seed-2')],
    });
    const first = store.enqueue(request);
    const other = store.enqueue({
      ...request,
      ingress: { ...request.ingress, ...scope },
    });
    for (const id of seed.deliveryIds) {
      const delivery = await store.getDelivery(id);
      await store.saveDelivery({ ...delivery!, status: 'succeeded' });
    }
    const receipts = await Promise.all([first, other]);
    expect(receipts.map((receipt) => receipt.duplicate)).toEqual([
      false,
      false,
    ]);
    expect(receipts[0]!.deliveryIds).not.toEqual(receipts[1]!.deliveryIds);
    await store.close();
  });
});

describe('AxInMemoryEventStore.waitForWork', () => {
  it('cancels the deadline timer and removes listeners on wake or shutdown', async () => {
    const clock = new AxManualEventClock();
    const sleep = vi.spyOn(clock, 'sleep');
    const store = new AxInMemoryEventStore({ clock });
    const controller = new AbortController();
    const publish = (id: string) =>
      store.enqueue({
        ingress: ingress(id, 'work'),
        deliveries: [{ ...descriptor(id), availableAt: 100 }],
        acceptedAt: 0,
        publishTimeoutMs: 0,
      });
    await publish('first');
    const waiting = store.waitForWork(controller.signal, clock);
    await publish('second');
    await waiting;
    expect(sleep.mock.calls[0]?.[1]?.aborted).toBe(true);
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);

    const stopped = store.waitForWork(controller.signal, clock);
    controller.abort(new Error('stop'));
    await expect(stopped).rejects.toThrow('stop');
    expect(sleep.mock.calls[1]?.[1]?.aborted).toBe(true);
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
    await store.close();
  });

  it('does not leak abort listeners on a reused signal', async () => {
    const store = new AxInMemoryEventStore();
    const controller = new AbortController();
    const { signal } = controller;

    // Mirror a worker loop: repeatedly wait for work, let work arrive (which
    // resolves the wait), then drain the queue so the next iteration waits
    // again. Each resolved wait must clean up its abort listener.
    for (let i = 0; i < 25; i++) {
      const waited = store.waitForWork(signal);
      await store.enqueue({
        ingress: ingress(`event-${i}`, 'work'),
        // A distinct instanceKey per iteration keeps claim() from being blocked
        // by the previously claimed (non-terminal) delivery.
        deliveries: [descriptor(`instance-${i}`)],
        acceptedAt: Date.now(),
        publishTimeoutMs: 1_000,
      });
      await waited;
      // Claim the delivery so it is no longer 'queued' and the next
      // waitForWork() actually waits instead of returning early.
      await store.claim(`worker-${i}`, Date.now());
    }

    expect(getEventListeners(signal, 'abort').length).toBe(0);
  });

  it('still rejects and cleans up when the signal aborts', async () => {
    const store = new AxInMemoryEventStore();
    const controller = new AbortController();
    const { signal } = controller;

    const waited = store.waitForWork(signal);
    const reason = new Error('shutting down');
    controller.abort(reason);

    await expect(waited).rejects.toBe(reason);
    expect(getEventListeners(signal, 'abort').length).toBe(0);
  });
});
